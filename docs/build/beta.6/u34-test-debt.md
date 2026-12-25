# Hand-over: u34-test-debt (beta.6 batch 10), builder

Branch `b6/u34-test-debt`, from `beta.6/scoping` (640f051). Docket D1874 to D1876, all `[I]`, all used. No migration.
Nothing under `src/` changed and no scenario's text changed. The brief is `docs/build/beta.6/batch10/u34-test-debt.md`.

**Read first: two things are the product's, and I left both as they are.**

1. **Uninstall does not name the hook scripts it deletes.** Its scenario says "uninstall names each file it changed"
   (D1758, `[V]`), and the old binding looked for three names. Read against the home before and after the run, every
   changed file is named but the 14 scripts in `~/.claude/hooks`. A developer sees "Claude Code: hooks removed" and
   neither the scripts nor their folder. The step says this exception aloud and is green on this branch. The binding
   without the exception is red on a branch of its own, **`b6/u34-uninstall-names-red`** (311dedd, one commit, not for
   merging). Question 1 under "For the owner".
2. **Install's record can refuse a command on a slow disk (flake row 9).** Each update waits at most 10 s for the lock
   (`RECORD_BUSY_MS`, `src/server/install-state.ts:130`), and the lock is not handed out in turn. This is what turns
   the test of eight processes red. What a developer sees: `treecontext install` stops after 10 s with exit code 1 and
   "could not be locked or written (database is locked): another treecontext command held it past 10 seconds, or this
   filesystem does not lock files. Nothing was recorded; run the command again." Claude Code is not wired at that
   point. The same command run again completes (both run in a throw-away home, with the lock held). Question 2.

## What was built, one commit for each fix

1. **An ambiguous id's ages (subject 6, finding 3; 611fb14).** The two entries are dated 3 days and 5 hours ago and each
   age is read by id (`journal-recall.steps.ts:817`); the three recorded sessions must read under ten minutes
   (`journal-workflow-continuity-u7-prefix.steps.ts:72`). Two rows in `u7-prefix-ids.json`.
2. **The count line, asked as the main agent (finding 2; 7dd2914).** The old lanes are in the session the main agent typed
   `/clear` in, and it asks with its marker and its call's record. One row; the changelog says "for lanes of the same
   session".
3. **Notes 5 to 9 (5476a69).** The import's control on a system that is not Windows; the profile's block held against
   the list of the client's events, and against the home's hook for hook; a worker's run; a plain reinstall; every
   file uninstall changed. 19 rows, 13 of them for the scenarios of note 6.
4. **D1765's comment (449d887).**
5. **The census (subject 2, finding 3; D1874; ef5a186).** `transcriptFiles` (`scripts/capture-census.ts:307`) reads
   `subagents/workflows/<run>/agent-*.jsonl` too. `archivesOf` (`:460`) looks for a call in the archives the store's
   tombstones name. Two new counts: `archived` (observed) and `archive-gone` (the archive cannot be read: inferred, so
   the census exits 3). README, `--help`, AGENTS.md, DESIGN.md and the changelog say so.
6. **Flake rows 7 and 8 (D1875; 93041c0).** `tests/helpers/wait-until.ts`, a bounded wait with the machine's one time
   factor, used in `tests/ticket-door.test.ts:659` and in the sandbox file's one way of starting a worker
   (`tests/sandboxed-workers.test.ts:130`).
7. **Flake row 9 (4584bfe).** The file's checks print the error stream of a process that failed
   (`tests/server/install-state.test.ts:39`). The cause is above.
8. **Flake row 5 (c15e22d).** The tests' own runs of Codex CLI cannot start its update. Nothing to switch off.

`tests/mutants/u34-test-debt.json` has 30 rows.

## How each cause was shown

| What | Shown by | Result |
|---|---|---|
| Row 7 | what the parent hands on, held for 400 ms | old test: `''` for `'late\n'`, as recorded; new test green |
| Row 8 | the door's record of the process, held for 1.5 s | old tests: `pid` null, as recorded, **and two more tests of the file red** for the same reason; all four green now |
| Row 8, whose fault | the phantom pass read | a worker with no process recorded yet is skipped, so a reader in that moment does no harm. The test's fault, not the door's |
| Row 9 | eight processes of 20 updates | quiet: 2 to 3 s. 40 busy processes: 2.8 to 3.0 s. Three processes syncing the disk: 16.7 s, four of eight gave up at 10.0 s |
| Row 9, again | my second whole run of the file | red by itself, with the reason now in the message |
| Row 5 | `--version`, `app-server` (40 s), `sandbox -- true` and `mcp get`, traced in a throw-away home with a newer version in the client's cache and stand-ins for the installers on PATH | no installer called, the cache untouched, no updater left |
| The census | a copy of this repository's own journal and four real sessions, counts alone | 9,981 calls, 9,336 of them by workflow subagents, which the old census left out. 318 stored, 9,663 archived, 0 LOST. Without the archive rule 9,663 would read LOST |

All of this was in throw-away homes; the holds in `src/` were taken back before any commit, and the copy is deleted.

## Tried and rejected

- **"A tombstone means archived", as the audit has it.** A call of an archived run that its archive does not hold is a
  real loss, and it would read as archived. The archive is read (row D1874 [4]).
- **A longer limit or a retry in row 9's test.** The brief says that a limit of the product's is told, not hidden.
- **`check_for_update_on_startup = false` in the tests' homes.** It would change nothing and would claim a cause.

## What surprised me

- The census looked up each call with a read of the whole store, about 50 ms a call. With the workflow subagents that
  was minutes a session, and my first run on real data did not end. It now reads the ids once. The store is live, so the
  order matters: staging, entries, archives, the way a call moves. A test and a row hold it.
- Row 5 on 2026-12-25: the package was replaced 37 s after a system update was started by hand on the same machine. The
  client did not do it by itself, as far as I can show.

## Choices a reviewer may question

- `archive-gone` counts as inferred (exit 3), not LOST (exit 1): nobody can say, and the census must not exit 0.
- An archive moved from the path its tombstone names is looked for by name in the `archive` folder beside the store.
- D1874 to D1876 are structural rows with no scenario, as D1775 is, since no scenario may change here.
- The census tests make the client's folder by hand, as the brief asks. Its lines are synthetic. The store, its
  retention, the tombstones and the archives are treecontext's own.

## Wrong claims of the notes

- The brief: 145 findings of the docket lint. It is 154 on this base, since u33 is merged.
- The brief and the record name two tests for row 8. Four had the fault.
- The record said Codex CLI "reinstalled itself". Nothing shows that it did.

## Checks

| Check | Result |
|---|---|
| Docket lint with the corpus | 154 before, 157 after: three "inferred", one for each of my rows |
| Typecheck, lint, release-scan | clean |
| Mutants of this unit | 30 of 30 RED in the unit's file, 2 of 2 in `u7-prefix-ids.json`; the controls green. Eight stood on the old bindings (findings 2 and 3, five of notes 5 to 9) |
| Each changed scenario, three times, alone | green each time (19 scenarios in six shards, and the census file) |
| `ticket-door`, `sandboxed-workers`, `install-state`, whole | 68, 22 and one skipped, 29. The first two three times and once more at the end; the third seven times, red once by row 9's cause |
| `old-lanes`, `search-aside`, `server/export-prefix` | 15, 45, 33 passed |
| `feature-guards`, `mutation-table-guard`, `release-notes-words`, `readme-commands` and `tool-words` | 20, 1, 15, 46 passed |
| Shards whole: `journal-install`, `journal-recall`, `journal-workflow-reading`, `journal-clients` | 110, 32, 50, 65 passed |
| Merge tried with the other open units | the usual conflicts in `CHANGELOG.md`, `DESIGN.md` and `DOCKET.md` alone; every row's text is found once on each branch |

Bindings of this unit, by my own reading: hollow 0, half-lit 0, vacuous 0, unlit 0, absent 0, mirror 0, **narrowed 1**
("uninstall names each file it changed", question 1).

**Not done:** the full suite (the batch says so), Windows and macOS, the shards `journal-orchestration`, `journal-workers`
and `journal-workflow-continuity` whole. No scenario was added or renamed, so `run-manifest.ndjson` needs nothing.

## For the owner

1. **Should uninstall name the hook scripts?**
   - Example: a developer runs `treecontext uninstall`. It prints the settings file, the MCP entry and the skill by path, and
     for the 14 scripts it deletes only "Claude Code: hooks removed".
   - The case against: these are treecontext's own files, and 14 paths would bury the lines that matter.
   - Recommendation: name the folder in that one line, "hooks removed from ~/.claude/hooks", as the skill is named by
     its folder. One line of the installer; the red branch turns green with it (tried, not kept).
2. **Should anything change for the 10 s wait on install's record?**
   - Example: two installs at once on a disk so slow that one of them waits 10 s. It stops with the words above, and
     the developer runs it again.
   - The case against a change: it takes a very slow disk or a burst no person makes; the refusal is said, records
     nothing, and is mended by its own advice. A longer wait makes every real lock take longer to report.
   - Recommendation: leave the product. Let the test's driver do what the message says, run a refused update again, and
     count it as landed only then. I did not do it, because the brief keeps this for your word. One wording is not
     exact: "another treecontext command held it past 10 seconds", where several commands took turns.
3. For your read, no action needed: D1874 to D1876 are `[I]`, tests and tools only.

## After the review

The fixer of the review's notes (`docs/build/beta.6/review-u34-test-debt.md`, MERGEABLE WITH NOTES), a new agent.
Nothing under `src/` changed, no `.feature` file and no `[V]` row either. Where this section and the text above differ,
this section holds.

| Note | What was done |
|---|---|
| 1. The census said calls were matched when nothing was | `archive-gone` is counted apart, with a sentence of its own: "N call(s) may be in an archive that cannot be read: retention archived their session or their workflow run, and the archive is missing or damaged." `report()` is now `renderReport()` and returns the text, so a test reads it (`scripts/capture-census.ts`). Rows D1874 [8] and [9] |
| 2. Four rules of the archive reader had no test | A test and a row for each of the four, D1874 [10] to [13]. The fourth, an archived call with no id matched by its text, keeps its code: a store from before ids were stored has such calls, and without the rule each would read LOST once archived |
| 3. A call can read LOST when the archive that held it is gone | The words of `--help` are now in the README and in D1874. D1874's comment says why the rule stays narrow. The test of a call journaled under a later session holds both halves: `archived` with the file, LOST without it |
| 4. Six tests had flake row 8's fault, not four | The row names all six, and says "four times", so a merge takes this branch's row as it is. "Four had the fault" and "two more tests of the file red" above are wrong: six, and four more |
| 5. Two sentences of the documents | The changelog entry says that `0.1.0-beta.5` does the same. Flake row 5 and D1875's comment name the fifth Codex command, `mcp list`, which the reviewer traced; I did not trace it again |
| 6. The block's matchers come from its own writer | No change, as the review says. The count above, "mirror 0", should read **mirror 1** |

**One half of a rule has no test.** The archive reader takes only entries that are labelled as captured and have a tool
name. The test holds the tool name. No test holds the label, because retention archives captured entries alone, so no
archive it makes for a session holds another kind.

**Run on the built thing:** the census command, in a throw-away home, on a session of 3 calls whose archive was moved
away. It prints 3 under `archive-gone` and the new sentence, no word of a match, and exits 3.

| Check | Result |
|---|---|
| `capture-census` | 25 passed (20 before) |
| The rows of D1874 | 13 of 13 RED, the controls green |
| `mutation-table-guard`, `feature-guards`, `release-notes-words`, `tool-words`, `readme-commands` | 1, 20, 15, 16, 30 passed |
| The shard `journal-clients` (it reads the README) | 65 passed |
| Typecheck, lint, release-scan | clean |
| Docket lint with the corpus | 157, as before this round |

Not run: the full suite, Windows, macOS, and the unit's other 23 mutant rows, whose files did not change. Bindings of
this round: hollow 0, half-lit 0, vacuous 0, narrowed 0, unlit 1 (the label, above), absent 0, mirror 0. Nothing new for
the owner.
