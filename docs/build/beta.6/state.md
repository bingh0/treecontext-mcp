# Where the beta.6 build stands (kept by the coordinator; read this first after a /clear)

Written 2026-12-25 08:20 UTC. The branch is `beta.6/scoping`, ahead of its remote; nothing since 1546e98 is pushed.
Batches 7 (u23) and 8 (u24, u25, u26) passed their gates and are merged at 728894f: `gate-batch7.md` (second part), `gate-batch8.md`.
"The notes folder" is the coordinator's, outside the repository; the journal's newest chapter names it.
The journal's entries of this night: chapter `5c127ba8`, bookmark `edc045b7`. A subagent's compaction may have left the session that wrote them registered
in a unit's worktree (what u36 repairs); then the main checkout's status and search do not list them: export them by id, or ask with scope `all`.

## How to spend the strongest model

It burned a week's allowance in half an hour when it fanned out. So: **every agent and workflow call names its model, `opus`, always**;
one left unnamed inherits the main session's. The strongest model does three things, one at a time: a gate, framing a ruling for the
owner, and reading what is hard. Builders, reviewers and fixers stay on Opus. No agent fans out.

## Units

| Unit | Branch | State |
| --- | --- | --- |
| u22 Windows session identity | merged | its proof is the Windows lane of the matrix, not run yet |
| u28 macOS letter-case probe | merged | its answer is the macOS lane's one line |
| u33 the tools' words | merged at f3c7b00 | suite: 5 failures, none its own, all green alone (`docs/flake-record.md` rows 5, 8, 9) |
| u23 interrupted turns | merged at 728894f | gate: MERGE (`gate-batch7.md`, second part); nine items for the owner |
| u24 columns, retention, migration 056 | merged at 728894f | gate: MERGE (`gate-batch8.md`); the schema head is 56 |
| u25 the packet keeps its chapter | merged at 728894f | gate: MERGE |
| u26 a report once in a lane | merged at 728894f | gate: MERGE |
| u27 dependencies | `b6/u27-dependencies` 46656fb | reviews passed. Merge only while no agent runs: every worktree links the main checkout's `node_modules`, and the merge needs `npm ci`. `DESIGN.md` line 698: 2.6.0 is the lowest version accepted |
| u30 install fixes | `b6/u30-install-fixes` 1c76f37 | both reviews read, notes fixed; in the trial merge `b6/trial-batch10` (running) |
| u31 nothing imported adds a line to the packet | `b6/u31-packet-lines` faa381f | review passed, notes fixed; in the trial merge `b6/trial-batch10` |
| u37 an entry with an impossible date | `b6/u37-odd-dates` 5e0d8fc, based on u31 | review passed, notes fixed; in the trial merge `b6/trial-batch10` |
| u32 the upgrade's words | `b6/u32-upgrade-words` 0bdb880 | review passed, notes 1 to 6 fixed; note 7 (going back to beta.5 in mid-session) is for the gate; in the trial merge `b6/trial-batch10` |
| u34 test debt | `b6/u34-test-debt` 4261a4a | review: MERGEABLE WITH NOTES; its notes are being fixed (wf_c906b007-739) |
| u35 other tools' hooks are left alone | `b6/u35-other-hooks` ee0c2df, based on u30 | built; its review is running (wf_c906b007-739), one fix round where needed; merges after u30 |
| u36 a subagent's compaction never moves the session | `b6/u36-compaction-lane` e83e259 | second review: FIX FIRST (a session whose worktree was removed stays held in it; the fix was tried); fix round 2 and a third review are running (wf_a5f87179-e4c). Part 5 (a start that claims a recovery note settles the older ones) would change D430, ratified: for the owner, recommended yes; the change is 42db6e5, taken out by c9678e0 |
| u29 the status reply's shape | brief in `batch9/` | launch when batches 7 and 8 are merged |

The workflows go on by themselves after a `/clear` and write their reviews to this folder, uncommitted: commit them as they come.

## The queue for the strongest model, in this order

1. Done: the gate of u23 (MERGE) and the gate of batch 8 (MERGE), both merged. The red test of the trial tree was what D1824
   means; it is held as that by 4dc1bd6 (the plan before the subagent's summary, on a longer page of the same search).
2. **The gate of the next trial tree**, `b6/trial-batch10` (u30, u31, u37, u32 on 728894f; an Opus agent merges it and runs the
   suite once: wf_c906b007-739, log `suite-trial-batch10.log` in the notes folder). u32's note 7 is that gate's. Then u35 after
   its review, u34 after its notes, u36 after its third review.
3. **Framing for the owner, one question at a time**, each with a second agent's attack first:
   - Events sent after the shell moved to another project go to that project's journal and wait there unread
     (`2-capture-verified.md`). Recommendation so far: the project the session started in.
   - A subagent's message while it works is read as the developer's turn (`5-whose-words-verified.md`); amends D1754.
   - `treecontext_clear` leaves staged copies for up to a day, also with `--secure-delete` (`4-tools-verified.md`).
   - A message by a `bridge:` address is read as the developer's; amends D1767.
   - The Windows marker (`design-windows-marker.md` and its attack): part B takes up what the owner held in D1815 before the
     tester's fact has come. Say so to him.
   - Which client's version install reads (`design-version-read.md` and its attack: build less, about 120 lines).
   - May a start that is handed the newest recovery note settle the older ones (u36's hand-over; D430)?
   - Smaller: the shipped MCP SDK step of u27 (keep it, recommended); text the assistant writes before a tool call; the npm name
     `treecontext`.
4. **The read lists owed to the owner:** `gate-batch6.md` (13 items), `gate-batch7.md` (11 questions on u22, 9 on u23) and
   `gate-batch8.md` (19, the first three to be seen before the release: a subagent's report off a short page, the missed pass
   mark, the packet's line naming an entry itself replaced).

## With the owner now, not answered

1. How a developer learns that another tool's hook interferes: A README, B doctor, C one line and doctor, D C and an editing command.
   Recommended: C, with three changes (run the real plugin first; once per machine; "keep both" as a choice).
2. Where a subagent's compaction summary is found: A its own lane, B both, C the hidden copy only. Recommended: A, with a bounded preview.
   Narrows D1640, D1617 and D374/D429.
3. Whether to push a branch of u22 and u28 alone and run the three-system matrix on it (about 70 minutes). Not the whole of
   `beta.6/scoping`: the brief of u31 tells how the released build's packet can be forged, and the fix is not out.

Never push without his yes.

## Then

Merged: u23, u24, u25, u26. Merge in this order as gates and reviews pass: u30, u35; u31, u37; u32, u36, u34. The full suite once for each batch.
Then u29, the two designs if ruled, the documentation unit (its brief is the table of `7-docs-verified.md`), u27 when all is quiet, the
full mutation table, the outside gate, smoke tests, the version, the release. The worker skills' formal scope has not started: remind the
owner at each batch.
