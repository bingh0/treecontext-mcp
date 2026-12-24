# Review of u21-leftovers, round 1

Branch `b6/u21-leftovers` at 6fcce56, against `beta.6/scoping` (merge base ea1f298). My probes were an untracked
mutant file, an untracked copy of a test file and one source line changed and put back; all are gone. `git status` is
clean and HEAD has not moved.

VERDICT: MERGEABLE WITH NOTES

All three parts of the brief are done. Every re-aimed row is RED on my own run, the guard works, the one source line
returns the same rows faster, and the docket rows match the brief and the recordings' account. Five notes, none
blocking. N1 and N2 are cheap and worth a fix before the merge.

## Notes

**N1. The read that row `C F-11` was written for is now held by nothing** (`tests/mutants/fx3-readers.json`, the row
"leg pointer reads the event's session's row only"). The builder says so and leaves it to the owner. The brief asks for
the same mutation, and the re-aimed row takes out two reads together, so losing the first one alone goes unseen.

- Confirmed: with `let reg = sessionId` in `src/hooks/post-tool-door.ts:57`, the `C F-11` test stays green.
- The behaviour is real. I ran the same test without line 12 of the recording (the subagent's stop), so the leg is
  still running when its report arrives. The unchanged source adds the line that names the leg and run "r1"; with the
  first read taken out, nothing is added.
- Fix: a second case in `tests/workflow-result-line-hook.test.ts`, as `C F-11` but with
  `lines: (l) => l > 8 && l !== 12 && l <= result!`, asserting that the added line names the leg and "r1"; and a row
  with the plain mutation, aimed at that case. It is composed, and its comment should say so.
- For whoever writes it: the line in that state reads "left no summary row in the store; its key lookup says how it
  ended", of a leg that has not ended. Those words are older than this unit. I did not follow them up.

**N2. The fence's Declined entry now says two opposite things** (`features/OUT-OF-SCOPE.md:283-293`). It says the
server's notice at exit "is open for beta.6" and "Reopens in beta.6 when that design is attacked and holds", and then
"Not built in beta.6". An agent that reads the reopening condition may take the work up.

- The hand-over's reason for leaving it is only partly right. The one fence text a mutant row quotes there is the line
  `  and holds, or when a user reports such a run. (D1581, D1580, D1305,`, and test 14 reads only the citation. No test
  or row quotes the two sentences before it.
- Fix: keep that line as it is and reword what comes before it. For example: "was open for beta.6 as an improvement,
  not owed, and is not built there. Reopens with the work on Windows session identity, when that design is attacked".
  Then run the row "fx19-words D1581: the Declined entry cites no row" and test 14.

**N3. The hand-over's row totals are one short.** The base has 1276 rows and the branch 1277, not 1275 and 1276. The 13
stale rows are right, and so is 0 after.

**N4. The Codex CLI and Antigravity CLI entry has its new citation in the middle** (`features/OUT-OF-SCOPE.md:442`). The
fence's own header says an entry ends with one trailing parenthetical. Move `D1800, 2026-12-24` to the end, as the
compaction and Windows entries do. The lint does not report it.

**N5. Two small gaps in the new tests' reach.** Neither is a fault in the code.

- The added `tree_id` clause may read the first tree only and all 13 tests of `tests/old-lanes.test.ts` stay green: no
  test holds a lane whose work is in a second namespace.
- The staged check may use `>` for `>=` and they stay green too.

## Boundary inventory

| Door | Far side | Where the input comes from | Who listed the "every" |
|---|---|---|---|
| The guard | `scripts/mutation-check.mjs` | the real table and sources | the directory listing, as the runner's |
| The read for work seen since | SQLite, and stores of earlier builds | rows written by hand through the registry's functions | none |
| D1801, D1802 | Antigravity CLI 1.6.4, Codex CLI 0.180.0 | cited: the coordinator's account; the recordings are not in the repository | the account's own counts |
| D1797 | Claude Code 2.1.332 | recorded; the fixture is in the repository and the scenario of D650 replays it | none |
| D1800, D1803 | the owner | the brief's wording of his rulings | none |

## Rungs

1. **Census against the foreign record.**
   - The table: my own count, with the runner's rule, gives 13 stale of 1276 on the main checkout and 0 of 1277 on the
     branch, with no name used twice.
   - The filters, which the guard does not check: 1236 rows carry one. I matched each against the test and scenario
     names. 27 did not match; they aim at four files whose test names are put together at run time or carry
     punctuation the filter leaves open. I did not run those 27.
   - D1801 and D1802: checked against the account only. I did not open the recordings.
2. **Mutation: ran.** The 12 re-aimed and 2 new rows: 14 RED, 0 SURVIVOR, 0 UNCLEAR, 88 seconds. Of my own probes, 2 were
   RED (the boundary read from any session; a wrong tree) and 4 survived (N1, N5, and the second read of `C F-11` alone
   against that one test). A seventh probe, of the fence's words, did not run: my time limit ended it.
3. **Executing the built thing: ran**, on a copy of this project's store (22,167 rows, 2 trees), since deleted.
   - Plan before: `SCAN nodes`. After: `SEARCH nodes USING INDEX idx_nodes_session_key` on all three columns.
   - 30 reads of three sessions each: the same rows from both forms, 15.2 ms on average before and 0.8 ms after.
4. **Not run:** the full suite and the full mutation table (the coordinator's, by the brief); the older rows whose source
   is `src/subagent-endings.ts`; the installer tests, which name `AGENTS.md` only as a file of the user's.

## Tests run

- The guard, `old-lanes`, `subagent-endings`, `search-aside`, `feature-guards`, `release-notes-words` and
  `mutation-check-selection`: 157 passed.
- `session-ends`, `session-start-resume-after-upgrade`, `bench/start-reads`, `flat-store-server`, `doctor-interpreter`,
  `install-harness-dialects`, and the shards `journal-workflow-reading`, `-continuity`, `-briefs`,
  `journal-agent-surface` and `journal-forks`: 393 passed.
- Typecheck, lint and release-scan: clean. No home path, host name or user name in the added lines.
- Docket lint: 139 findings on the base and 143 on the branch: the five `[inferred]` marks of the new `[I]` rows, less
  D1734's old one.

## Against the brief

- **The removed row** is rightly removed. D1741 made what it mutated the ruled behaviour, and the two
  `u5-install-links D1741` rows hold that.
- **The rulings.** D1800 and D1803 say what the brief says. D1797 to D1799 are `[I]`, with the owner's acceptance in the
  comment. That is the careful reading, since the brief names only item 3 as ruled.
- **D1801** leaves out the brief's "before any hook sees it", because the account shows only that no `PostToolUse` fired
  and the server received nothing. That is right.
- **D1733** does not already say what D1800 says, so the row was needed.
- One line changed under `src/`, no migration, no scenario. The `AGENTS.md` sentence about the guard is outside the
  brief's list, but it belongs with it.

## Stale rows this unit or its neighbours cause

None. I merged the branch with u19 (2c9650c) and with u20 (1bc177c) outside the worktree and counted again: 0 stale of
1284 and 0 of 1295. Both merges conflict in `features/DOCKET.md`, where every unit adds at the end. If u19 or u20 moves
on, the guard will say.

## Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 0 / narrowed 2 (the guard does not check a filter; the tree clause is read on one tree)
/ unlit 1 (N1) / absent 0 / mirror 0
