# Where the beta.6 build stands (kept by the coordinator; read this first after a /clear)

Written 2026-12-25 10:05 UTC. The branch is `beta.6/scoping`, ahead of its remote; nothing since 1546e98 is pushed.
Batches 7, 8 and 10 passed their gates and are merged at 86776d4: `gate-batch7.md` (second part), `gate-batch8.md`, `gate-batch10.md`.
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
| u22, u28, u33 | merged | u22's proof is the Windows lane of the matrix, u28's the macOS lane's one line: neither run yet |
| u23, u24, u25, u26 | merged at 728894f | gates: `gate-batch7.md` (second part), `gate-batch8.md`. The schema head is 56 |
| u30, u31, u32, u34, u35, u36, u37 | merged at 86776d4 | gate: `gate-batch10.md`. Suite on the trial tree: 6025 passed, 1 failed (flake row 10, new: a packet test that reads the clock twice). u36's part 5 waits for the owner (D430): the change is 42db6e5, taken out by c9678e0 |
| u27 dependencies | merged | `npm ci` done in the main checkout. Suite on the merged head: 6025 passed, 1 failed (`tests/ticket-door.test.ts`, the sibling of flake row 7, green alone). `DESIGN.md`: 2.6.0 is the lowest MCP SDK version accepted |
| u29 the status reply's shape | merged | gate: `gate-batch9.md`. Suite on the merged head: 6036 passed, 1 failed (flake row 11, new: the sidecar shard's first drain, `database is locked`, green alone; to trace before the release) |

The workflows go on by themselves after a `/clear` and write their reviews to this folder, uncommitted: commit them as they come.

## The queue for the strongest model, in this order

1. Done: the gates of u23, of batch 8 and of batch 10, all MERGE, all merged (86776d4). Every unit built so far is in
   `beta.6/scoping`, u27 too.
2. The work the owner agreed to for while he is away (2026-12-25) is done, all merged at 8c751b0:
   - u38-docs, gated (`gate-batch11.md`). "Going back" in the README changed twice after its last independent run (the gate's
     rewrite, then the correction the smoke tests forced): run it whole, as written, at the release's smoke test.
   - Smoke tests of the packed build (`smoke-beta6.md`): one failure, that sentence, corrected; the rest passed.
   - The full mutation table (`mutation-table-merged.md`): 1,857 rows, all RED, on 446098b.
   - Flake rows 7, 10, 11 and 12 closed, all in tests (`flakes-10-11.md`); row 11 was the test's, not the product's.
   - **The whole suite on 8c751b0: 344 files, 6048 passed, 1 skipped, 0 failed.**
   What is left needs the owner: the push for the three-system matrix (the whole branch, or u22 and u28 alone: asked, not
   answered), the outside review, the version (`package.json` still reads 0.1.0-beta.5), the release; and his read lists.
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
   mark, the packet's line naming an entry itself replaced). And `gate-batch9.md` (7), `gate-batch11.md` (5, and two from the smoke tests), `gate-batch10.md` (13; the first four to rule: the recovery
   notes of D430, a `settings.json` that does not parse, Codex's trust of another tool's hook at an uninstall, the second
   sentence of the hooks ruling).

## Batch 12 (2026-12-26): the owner's rulings of the day

Ruled in chat: the kept copy for an edit made before the upgrade (u39); another tool's hook, option C with the attack's
changes (u40, which first runs the real plugin and stops at a README section if it does not cut our answers); a subagent's
compaction summary in its own lane with a bounded preview (u41). Briefs: `batch12/`, base c6e82c5. Build, review and one
fix round run as workflow `wf_bfeb4b46-abd` on Opus; branches `b6/u39-kept-copy`, `b6/u40-other-hooks-told`,
`b6/u41-compaction-summary-lane`. Each needs its gate, then the whole suite once on the merged head.

Put to him the same day, attacked by a second agent first, NOT yet ruled (the journal's bookmark `714336f9` has each
with what held and what changed): D430's recovery notes (u42: yes; 28 wait here); a report off a short page (build
nothing); the pass mark (accept, a new mark); the packet's line (name the end of the chain; with u45); a settings file
that does not parse, `~/.claude.json` too (u43, after u39); Codex's empty group (u44); the handoff door's three faults
(u45). Briefs for u42 to u45 are not written.

## With the owner now, not answered

1. How a developer learns that another tool's hook interferes: A README, B doctor, C one line and doctor, D C and an editing command.
   Recommended: C, with three changes (run the real plugin first; once per machine; "keep both" as a choice).
2. Where a subagent's compaction summary is found: A its own lane, B both, C the hidden copy only. Recommended: A, with a bounded preview.
   Narrows D1640, D1617 and D374/D429.
3. Whether to push a branch of u22 and u28 alone and run the three-system matrix on it (about 70 minutes). Not the whole of
   `beta.6/scoping`: the brief of u31 tells how the released build's packet can be forged, and the fix is not out.

Never push without his yes.

## Then

Merged: every unit. Then the two designs if ruled, the documentation unit (its brief is the table of `7-docs-verified.md`), the
full mutation table, the outside gate, smoke tests, the version, the release. The worker skills' formal scope has not started: remind the
owner at each batch.
