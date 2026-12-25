# Review, round 1: u34-test-debt

Branch `b6/u34-test-debt` at 4261a4a, against its base 640f051. The builder's worktree was only read, and is clean. All
runs were in scratch copies of the base and the branch, with throw-away homes.

VERDICT: MERGEABLE WITH NOTES

No finding holds the merge. Every fix does what the brief asks, and the hand-over's two product findings are true. The six
notes are small. Notes 1, 2 and 3 are a few lines each and worth one short fix round.

Nothing under `src/` changed, no `.feature` file changed, and `run-manifest.ndjson` did not change. The one line changed in an
existing docket row is `D1765`'s comment, which the brief asks for. No `[V]` row was edited.

## Notes

### 1. The census says that calls were matched when nothing was matched

- `scripts/capture-census.ts`, `report()`: every status in `INFERRED` gets one sentence, and `archive-gone` is now in that list.
- **Ran** the command on a session of 3 calls whose archive I had moved away. The table is right: 3 under `archive-gone`, exit
  3. The next line says:

      3 call(s) are INFERRED, unverified: matched by session, tool, time and input text, not by id (output equality is not checked).

  Nothing was matched, and nothing names the archive. The changelog says "If an archive cannot be read, it says so"; only
  the column's title does.
- The tests read the statuses and the exit code, never this text.
- **Fix:** count `archive-gone` apart, with a sentence of its own: "N call(s) may be in an archive that cannot be read". A
  test on the text.

### 2. Four rules of the archive reader have no test

Hand mutations of `archivesOf` and `nodesOf`, `tests/capture-census.test.ts` whole:

| Mutation | Result |
|---|---|
| Only archives that name the call's own session or run are read (the comment's case of a subagent that works on across a `/clear`) | green |
| An archive moved to the folder beside the store is not looked for (the hand-over names this rule) | green |
| Any archived row that carries the id counts, a note too (in the store only a captured tool row does, D400 and D401) | green |
| Archived calls are not offered to the inference by input text | green |
| The archive is found by the session alone, not by the run | RED |

**Fix:** a test and a row for the first three. For the fourth, a test or no code.

### 3. A call can still read LOST when the archive that held it is gone

- `goneFor` looks only at archives that name the call's own session or run. A subagent that works on across a `/clear` has its
  calls journaled under the later session.
- **Ran:** both sessions archived, the later one's file deleted. The call reads LOST, exit 1. With the file there it reads
  `archived`.
- `--help` words it rightly ("archived the call's session or its workflow run"). D1874 ("the calls it may have held") and the
  README ("an archive that may have held them") promise more.
- Rare. **Fix:** the words of `--help` in both places. Reading every missing archive as "may have held it" would hide real
  losses.

### 4. Flake row 8: six tests had the fault, not four

- I held the door just before its record of the process, 1.5 s, blocking, as a loaded machine would.
  - Base: 6 of 22 red. Beside the four the row names: "a sandbox of that kind ended with every process in it" and
    "records that it could not read its numbering".
  - Branch: 22 of 22 green.
- So the fix is wider than claimed, since it sits in the file's one way of starting a worker. Only the count is wrong, in the
  row and in the hand-over.

### 5. Two sentences of the documents

- The census entry in `CHANGELOG.md` does not say since when. The batch's rules ask for it, and D1874's comment has it:
  `0.1.0-beta.5` does the same.
- Flake row 5 lists four Codex commands as what the tests run. They also run `codex mcp list` (`tests/journal/install-harness.ts`
  and `journal-install.steps.ts`). I traced it too: no installer called.

### 6. "The hooks block this build writes" is still partly held against its own writer

- The events are now held against the client's list, as note 7 of the audit asked. The matchers come from `claudeHooksBlock()`,
  and the comment says so. The commands are compared between the two files only.
- Mutants that stay green on the three scenarios: no hook for a `/clear` start; `Stop` running another script. The first is
  caught by three other scenarios of the same shard. I did not look for what catches the second.
- No fix needed. The hand-over's "mirror 0" should read 1.

## The reproductions, base and branch

| Item | Base | Branch |
|---|---|---|
| Ages (finding 3) | both mutants stay green | both RED |
| Count line (finding 2) | the mutant stays green | RED; the line says "8 subagent lanes of this session's chain" |
| Notes 5, 7, 8 | the five mutants stay green | all RED |
| Note 9, plain reinstall | ran `--force` | runs what the developer types; `--force` over an edited skill is held by `tests/server/install-beside-developer-hooks.test.ts`, checked |
| Census, a made session of 3 calls, all archived | reads 2 calls, both LOST, exit 1 | reads 3, all archived, exit 0 |
| Row 7, the hand-on held 400 ms | red, `''` for `'late\n'` | green |
| Row 8, the door's write held | 6 red | green |
| Row 9, the message | "expected 1 to be +0" | names the lock |
| D1765's comment | says the lookup is not bound from a recording | right: `journal-legs-u11-sentback.steps.ts` asks the query tool on `sentback-leg-with-checkpoint` |

**The two product findings, checked:**

- **Uninstall's hook scripts.** The red branch is red and lists the 14 scripts. With the one-line change the hand-over
  proposes it is green.
- **The record's lock.** I held it for 14 s and ran `install`: exit 1 after 10.2 s, with the words the hand-over quotes, and
  neither hooks nor MCP entry written. The same command run again after the lock was gone completed.

## What was run, by rung

- **Far side, the census:**
  - The client's own folders on this machine: 1,100 workflow transcripts and 150 Agent-tool ones, in the two layouts the census
    reads. No third layout. 303 `journal.jsonl`, rightly left out.
  - Nine real sessions against a copy of this repository's journal (counts only, the copy deleted): 15,344 calls, 13,786 by
    workflow subagents, all of those archived. 4 LOST, none by a workflow subagent.
  - The four are real: no archive and no store on this machine has their ids. Three are calls the developer refused or stopped
    (unit u23's subject). The fourth is a Bash call that begins with a `cd` out of the project; I did not trace it further.
- **Far side, Codex:** the five commands under `strace`, in a home whose version cache names 99.0.0, with stand-ins for the
  installers first on PATH. None was called and the cache was untouched. `app-server` fetches the client's plugin list
  with git; that is no update.
- **Mutation:** 32 of 32 rows RED in my copy, every control green. The eight that the hand-over says stood on the old bindings
  do stand there. Hand mutations: notes 2 and 6.
- **Executed:** the census command, `install`, `uninstall`, the held door.
- **Tests, all green:** `capture-census` 20, `ticket-door` 68, `sandboxed-workers` 22 and one skipped, `install-state` 29, `old-lanes` 15,
  `export-prefix` 33, `feature-guards` 20, `release-notes-words` 15, `tool-words` 16, `readme-commands` 30, `mutation-table-guard`; the
  shards `journal-install` 110, `journal-clients` 65, `journal-recall` 32 and `journal-workflow-reading` 50 whole; the changed
  scenarios of the other three shards by name.
- Typecheck, lint and release-scan clean. Docket lint with the corpus: 154 on the base, 157 on the branch, as said.
- **Not run:** the full suite, Windows, macOS, `tests/search-aside.test.ts` (neither it nor its source changed), and row 9's
  disk load, which would have disturbed the other agents.

Bindings: hollow 0, half-lit 0, vacuous 0, narrowed 1 (uninstall's names), unlit 4 (note 2), absent 1 (note 1), mirror 1
(note 6).

## Merging

- `docs/flake-record.md` conflicts with the base as it is now: row 8 there says "seen four times", the branch says three. Take the
  branch's row and write four.
- Merged in scratch with `b6/u35-other-hooks` (which holds u23 and u30) and with `b6/trial-batch8`: the code merges cleanly, the
  mutation-table guard is green, and so is every rebound scenario. With u23, "the client's list" gains `Interrupt`, and the
  steps follow it.
- `CHANGELOG.md`, `features/DESIGN.md` and `features/DOCKET.md` conflict as usual.

## Choices for the gate

1. **D1758 `[V]`, "uninstall names each file it changed", is green with an exception for the hook scripts.** The row is not
   changed, the step says the exception aloud, and the honest binding is red on `b6/u34-uninstall-names-red`. That is the
   brief's way, but a green scenario now stands beside words that are not wholly true. It is question 1 for the owner. I
   agree with the recommendation: name the folder in the one line.
2. **The 10 s wait on the record is left alone** (question 2). I agree.
3. **`archive-gone` exits 3, not 1.** The builder's choice, said in the hand-over. Reasonable.
4. **An archive is also looked for beside the store.** Beyond the brief, said in the hand-over, untested (note 2).
5. **The census now reads the store's ids once, in the order a call moves.** Beyond the brief, said, and needed: thousands of
   calls a session. It has a test and a row.

I found no choice of the owner's that was made silently.
