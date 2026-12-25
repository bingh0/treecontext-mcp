# Gate: beta.6 build batch 10, units u30, u31, u32, u34, u35, u36 and u37

Read on 2026-12-25 by the main session on the strongest model, with no agent. Judged on the merged tree
`b6/trial-batch10` (on `beta.6/scoping` at 728894f, which holds batches 7 and 8), at 5592e53. An Opus agent merged
u30, u31, u37, then u35, u36 and u34; I merged u32. Unit u33 of this batch was merged earlier.

This gate is thinner than those of batches 7 and 8, and says so: I read every review and each hand-over's questions,
not the diffs. These units are fixes for findings of the audit of 2026-12-24, each reproduced on the base and gone
on the branch by its reviewer, on the released builds where a release is concerned.

| Unit | Tip | Reviews | Verdict | In one line |
|---|---|---|---|---|
| u30 install fixes | 1c76f37 | FIX FIRST, fixed; MERGEABLE WITH NOTES, notes fixed | MERGE | Nine defects of install, uninstall and doctor; each shows on the base and is gone. The notes round changed 59 lines of source after its last review; u35's reviewer then ran install, reinstall, upgrade from all seven releases and uninstall on top of it. |
| u35 other tools' hooks | 27fb44c | MERGEABLE WITH NOTES, notes fixed | MERGE | The first sentence of the ruling of 2026-12-25 is built: 35 of 35 hooks of other tools kept. The second sentence is not built and is not promised anywhere. |
| u31 nothing imported adds a line | faa381f | MERGEABLE WITH NOTES, notes fixed | MERGE | The reviewer could not forge a developer's turn through a file, a merge or the insert tool (840, 910 and 1,675 cases). |
| u37 an impossible date | 5e0d8fc | MERGEABLE WITH NOTES, notes fixed | MERGE | The finding's file stops no reader any more; an ordinary entry prints byte for byte as before. |
| u32 the upgrade's words | 0bdb880 | MERGEABLE WITH NOTES, notes 1 to 6 fixed | MERGE | Run beside the published beta.5 server: no event lost, the false line gone. Note 7 is answered below. |
| u36 a subagent's compaction | 0912e06 | FIX FIRST, fixed; FIX FIRST, fixed; MERGEABLE WITH NOTES, notes done | MERGE | Parts 1 to 4. One narrow case the released build has right is a stated limit. Part 5 waits for the owner (D430). |
| u34 test debt | 9487e63 | MERGEABLE WITH NOTES, notes fixed | MERGE | Tests and tools only; nothing under `src/`, no scenario text. |

## What I ran, and what I did not

- **The merge of u32**, which the agent had left for a conflict it took for source (it is prose, the hooks'
  README): four text conflicts, both sides kept, the README taking u32's sentence on where a kept event waits and
  then u23's item. The resolution had dropped the closing brace the two sides shared in `tests/journal/standins.ts`;
  restored. Then typecheck and lint clean, the docket lint 188 (184 and the four marks of D1864 and D1865), u32's test
  files with the guards 145 of 145, the shard `journal-workflow-continuity` 110 of 110.
- **Relied on:** the agent's suite on the tree with all seven units (eddda8c): 6025 passed, 1 failed, 1 skipped; and
  the earlier one with u30, u31 and u37 alone: 5935 passed, 0 failed. Typecheck, lint, release-scan and build clean;
  docket lint 201, the 13 beyond 188 each an `[inferred]` mark of a new `[I]` row. The schema head is 56: no unit of
  this batch has a migration.
- **The one failure** is a flake of u31's test and is now row 10 of `docs/flake-record.md`:
  `tests/packet-printed-fields.test.ts` prints one packet twice and compares the texts, the import stamps each with
  the machine's clock, and the minute turned between them. Green alone 3 of 3. Open: the repair is one clock for
  both prints.
- **Not run by anyone on the merged tree:** the units' mutant rows, the three-OS matrix, a driven client. After the
  suite two commits were added (the flake row, one changelog sentence); `tests/release-notes-words.test.ts` was run
  on the second.

## What the gate was asked: going back to beta.5 in the middle of a session (u32, note 7)

**Accepted as built, and the changelog now says what it costs.** This build keeps the events that wait for its own
server where beta.5's drain does not look, because beta.5's drain took them in by its own rules and gave a briefed
subagent the wrong summary. The price: go back to beta.5 between a subagent's start and its stop, before this
build's server has opened the store, and beta.5 neither sees nor says that events wait; after the second upgrade all
are replayed, but that subagent has no stop on record and reads as not ended. The other choice is the wrong summary
for everyone who left a server running through an upgrade, which is the ordinary case. beta.5 cannot be changed. The
changelog said that beta.5 cannot say it; it did not say what the subagent then reads as. One sentence added
(5592e53).

## Notes for the merge and after (none blocks)

1. **Source changed after the last review** in u30 (59 lines), u32 (16), u31 (6) and u37 (2). u30's is covered by
   u35's review, which ran on top of it. The others are the reviewers' own tried fixes. The full mutation table
   before the release runs every row on the merged tree.
2. **A red scenario reached a reviewed head** (u35: builder and reviewer ran the install shard by name only). Its
   notes fixer found it and moved a fixture; the scenario's words are unchanged and the shard is green whole (138).
   For the next briefs: a unit that changes install runs that shard whole.
3. **u36's limit:** a session whose worktree was removed, compacted after a `cd` into a second worktree, stays
   registered there after it goes back to main, until that worktree is removed or the session starts again. The
   released build has this case right. The tried repair changes what happens after `git worktree move`, which no
   recording shows; record that move first.
4. **`run-manifest.ndjson`** as the suite wrote it is committed with the merge: 72 lines added, none removed.

## For the owner

Each item is in its unit's hand-over with an example, the case against and a recommendation. The gate's views are
its own; none was put to a second reader.

**To rule, because the build waits on it or a released version does it today**

1. **u36: may a new session that is handed the newest recovery note settle the older ones?** (amends D430). Eleven
   such notes wait in this project's main checkout; each of the next eleven new sessions is handed one. The change is
   built and taken out (42db6e5, c9678e0). *Recommendation:* yes.
2. **u35 item 1: a `settings.json` that does not parse** is set aside as `.bak` and a fresh one written, so other
   tools' hooks remain only in the copy. The charter has it so. Builder and reviewer both recommend that install
   refuse and name the file. *The gate's view:* theirs; it is the one place left where an install takes another
   tool's hook out of use, which your ruling of 2026-12-25 is about.
3. **u35 item 3: on Codex CLI an uninstall makes Codex stop running another tool's hook that stood after ours,**
   until it is trusted again (D406, ratified by D460; your newer ruling is wider). Leaving an empty group in our
   place kept the trust with the real Codex 0.180.0. *Recommendation:* do it, in a unit of its own. *The case
   against:* an uninstall then leaves an empty group behind.
4. **The second sentence of your ruling** ("if they interfere with treecontext, user should be notified with a
   pathway to choose one or the other") is not built. It is question 1 of the state file's unanswered list
   (recommended: C).

**To ratify or decide, none urgent**

5. u36: a session's checkout is the one Claude Code keeps it in, not where its shell stands (keep); and a later unit
   that registers a move at once from the `EnterWorktree` and `ExitWorktree` results (yes, a unit of its own).
6. u31 items 1 and 2, u37 items 1 and 2: a date ahead of the clock that a calendar holds still counts as the newest
   (a brief from a file dated 2096 hides the real one, for good); a brief from a file is shown as this checkout's
   own; a file whose date is not a number is refused whole with words nobody can use. All found, none changed, all
   older than these units. *The gate's view:* one small unit for the three, inside beta.6 if there is room: they
   are the same door as the forgery u31 closed.
7. u31 item 4: at the packet's limit the name of a second handoff gives way before the line that says an entry
   authorises nothing (D1862): keep.
8. u35 item 2 and u30 item 1: the "kept" line install prints for every `cbm-` script at every run (D1769): drop
   that prefix from the scripts folder too, as u35 recommends. u30's item 1 is closed by u35.
9. u35 item 4: hooks of a build from before beta.1, run from a checkout under another name, are now left without
   a word: leave it, as the hand-over; no published build wrote them.
10. u30 item 2: whether to reserve the package name that doctor prints in releases up to beta.5. Yours: it is a
    name on a public registry.
11. u32: a killed server is named for up to 90 seconds after it died: leave it.
12. u34 items 1 and 2: should uninstall name the hook scripts it deletes (D1758 says it does, and it names
    neither them nor their folder: the gate's view, yes, it is a `[V]` row the build does not meet); should
    anything change for the 10 s wait on install's record (no; flake row 9 says why).
13. **The docket.** `[I]` rows of this batch waiting for a word: D1852 to D1865, D1874 to D1876, D1878, D1879,
    D1881 to D1884, D1887 to D1889. D1877 holds your words whole.

## For the coordinator

- Merge `b6/trial-batch10` (with the manifest) into `beta.6/scoping`.
- Then: u29 (the status reply's shape; brief in `batch9/`), the framings for the owner, the documentation unit, u27
  when no agent runs, the full mutation table, the matrix.
