# Unit r1-outside-review-fixes: hand-over

Branch `b6/r1-outside-review-fixes`, base e871c8c2. Brief: `docs/build/beta.6/release/r1-outside-review-fixes.md`.
Docket rows D1932 (amends D1858) and D1933 (amends D1928), both `[I]`. No migration, no scenario's words changed, no
recorded page of a search changed. One commit for each item, and one for the documents.

## Built

| Item | What | Where |
|---|---|---|
| A (claim 1) | The new file takes the old one's name in one step on every system; nothing is unlinked first. On Windows a refusal (`EPERM`, `EACCES`, `EBUSY`) is tried again five times over 620 ms, then thrown: the old file as it was, the temporary file removed | `src/server/rename-over.ts` `renameOver`, called by `writeReplacing` (installer.ts), `writeAtomic` (install-state.ts) and `applyWire` (ccr-pane.ts) |
| B (claim 4) | A `metadata_filter` whose `session_id` is the session of a worker the registry holds is read as `n.session_key = ?`; that key is not compared with the metadata as well, any other key beside it is | `src/flat-store.ts` `workerLaneNamed`, `eligibility` |
| C (claim 3) | The line that says how a stopped call ended closes the preview, both boundaries moved by its length, the index's held to its cap | `src/hooks/interrupt.ts` `withResultLine` |
| D (claim 2) | The worktree's name through `printedName(.., PRINTED_NAME_CHARS)`; the lane's key keeps the name as it is | `placeInWords` (session-registry.ts), `selfThread` (checkpoints.ts) |
| E (claim 8) | The marker's temporary file is removed where the rename is refused | `atomicWriteJson` (session-beacon.ts) |

**ccr's configuration (A):** I made the code keep its comment's promise. The old file is never unlinked, so there is no
moment with neither; the comment now says that.

**A side effect, said in D1932 and in the changelog:** a file marked read-only on Windows, which install used to
replace, is now refused.

## Left as it is

- **Claim 6**, a `worker-...` session not found by its id: a new reply whose words nobody has settled. A bullet under
  "Known in this build", and row 19c of the beta.7 list. The brief asked for the bullet alone; the changelog says its
  bullets are on that list, so I added the row.
- **Claim 5**, the interrupted turn's reader: the first shape was never recorded, and the refused rewrite loses a
  better sentence and no entry. Row 19a.
- **Claim 7**, a redirection or a variable on treecontext's own hook line: ruled by D1854. Row 19b, a question for the owner.
- **A worker whose rows a merge brought with no registration** is named by the reply and is still searched by the
  metadata alone, so its notes are missed. The brief limits the reading to registered workers.
- **An index cap set below the preview** (`TREECONTEXT_INDEX_CAP` from 300 to about 520) can still hide the line of a
  stopped call: such a cap cuts every tool entry's hit there, and a short input was to read as before.
- `bindings.ts` `replaceEntry` keeps its own retry loop.

## Surprises

- The brief itself failed the release scan: it held the machine's home path. I replaced that path in the brief. The
  path stays in commit e871c8c2, which is on no remote branch here.
- Where a link's target was held on Windows, the old order could take the target away, replace the link with a plain
  file and say the target "is left as it was". That sentence is now true.
- Three mutation rows, not one, found the line of `placeInWords`: one of u4 and two of u34. All are re-aimed.

## Choices a reviewer will question

1. **One helper for three writers**, in a file of its own, where the brief named two functions and a third to settle.
2. **620 ms, and longer waits than `replaceEntry`'s 60 ms.** No measurement of how long Windows holds a file stands
   behind either. The number is one constant.
3. **A comment in `features/journal-install.feature` changed.** It said that on Windows the old file goes first. The
   scenario's steps are untouched. Its binding expected the old file gone on Windows, and now expects it there.
4. **A note in another session whose own metadata names a worker's session** (`session_id: "worker-..."`) was found by
   that filter and no longer is. The brief asks for this reading; I know of no writer of such a note.
5. No clause was added to the search tool's description: the reply gives the call ready to use.
6. No docket row for D: D1860 names the branch and not the worktree, and the brief asks for none.

## What was run, one at a time

| What | Result |
|---|---|
| `install-u30-fixes`, `ccr-pane` | 103 passed |
| `worker-lane-search` (new) | 3 passed |
| `search-page-differential` (its recording untouched), `worker-compaction-summary`, `search-names`, `search-aside` | 81 passed |
| `hooks/interrupt`, `metadata-filter`, `flat-store`, `newest-plan-seat`, `release-notes-words` | 101 passed |
| `packet-printed-fields`, `session-read-place` | 41 passed |
| `session-identity`, `fork-moved-from-sweep` | 59 passed |
| 11 related files of install, Codex's and Antigravity CLI's hooks | 419 passed |
| The feature guards, the mutation-table guard, the release's words, the tool's words and five more | 116 passed |
| The shards `journal-install` and `journal-orchestration`, whole | 247 passed |
| `journal-capture`, the scenarios on a stopped call | 3 passed |
| Typecheck, lint, release-scan, release-gate | clean |
| Docket lint with the corpus | 233 findings (231, and the two new `[I]` rows) |

**Mutation:** 12 new rows (`tests/mutants/r1-outside-review-fixes.json`) and the 4 re-aimed, all RED. They are the
revert checks: each item has a row that puts the old behaviour back.

**Not run:** the whole suite, the whole mutation table, the other rows aimed at the changed files, Windows, macOS.

**Only the Windows lane can show** (every Windows statement in these tests is by a platform said to be Windows and a
refusal the test makes): that Node's rename replaces an existing file there; what Windows answers while a client or a
scanner holds one, and whether 620 ms is enough; that a read-only file is refused; that a hook script `cmd` is running
can be replaced; and the installs of `install-u30-fixes` and of the D1858 scenario, which now expect the old file to be
there at the moment of the rename.

## For the owner

1. **Should install say so when it replaces a line of its own that you edited** (a log redirection, a variable)? Today
   it says `[updated]`. *Case against:* D1854 calls the line treecontext's, and one more message on a reinstall is noise.
   *I recommend* saying it, as install does for an edited script. For beta.7.
2. D1932 and D1933 are mine to propose and yours to ratify.

## Bindings

The new tests: hollow 0; half-lit 0; vacuous 0; narrowed 1 (the refusals of A and E are made by the test, so they show
what the writers do with a refusal and not when Windows gives one); unlit 0; absent 1 (no recording holds a stopped call
with a long input: the recorded lines are used with the command alone made longer); mirror 0.

## After the review

The review (`review-r1-outside-review-fixes.md`, FIX FIRST) had one finding and four notes. Each was reproduced first; none
was wrong. One commit for each.

| Point | Reproduced | What was done |
|---|---|---|
| F1 | The first rename refused: the old text in no file, no error | `applyWire` copies the file to its `.bak` name (`COPYFILE_EXCL`) before anything is written; a copy that fails is thrown, naming both files. **What I wrote above on ccr's configuration was wrong for a file that does not parse; it holds now** |
| N1 | A link whose target is always refused: the link gone, the target as it was, a warning | Said in D1932's comment; row 19d of the beta.7 list. No code: Windows gives one code for a held file and for one that may not be written |
| N2 | A worker's registration taken out: the named call finds 4 of 7 entries | Row 19e, and a sentence in the changelog. No code: the brief limits D1933 to registered workers. That `stores merge` carries no registration is by reading |
| N3 | Read | The comment is gone |
| N4 | Both mutants are now rows, and RED | The always-refused write must take at least 600 ms; one note whose metadata names the client's session is found, and one that only stands under that session is not |

- **One more loss that F1's fix ends.** A `.bak` name that another program took between the look and the move was overwritten
  on Linux and macOS. It is now refused, and that is how the test makes a copy fail.
- **Left:** where the copy was made and the new file is then refused every time, the copy stays beside the untouched file
  and the error does not name it. The next run uses `.bak.2`. `backupCorrupt` in install does the same.
- `ccr wire` still says "Moved the unreadable config aside to ...": what the developer finds is the same.

**Run, one at a time:** `install-u30-fixes`, `ccr-pane`, `worker-lane-search`, `search-page-differential` (its recording
untouched), the feature guards, the mutation-table guard, the release's words, the tool's words: 171 passed. The shard
`journal-install`, whole: green. The real `ccr wire --force` in a throw-away home, once in a directory that cannot be
written (refused, the file as it was) and once in an ordinary one. Typecheck, lint, release-scan and release-gate clean;
docket lint with the corpus 233, as before. **Mutation:** 3 new rows and the 6 earlier rows of D1932 and D1933: 9 RED.

**Not run:** the whole suite, the whole mutation table, Windows, macOS. Only the Windows lane shows how a copy of a held
file behaves there.

**Bindings now:** hollow 0; half-lit 0; vacuous 0; narrowed 1; unlit 0; absent 1; mirror 0. The narrowed and the absent are
the two named above.

**For the owner:** nothing new.
