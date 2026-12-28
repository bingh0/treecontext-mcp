# Where the beta.6 build stands (kept by the coordinator; read this first after a /clear)

Overtaken on 2026-12-27: read `gate-release.md` and `docs/beta7-list-2026-12-27.md`. What stands below is the state of 2026-12-26.

Written 2026-12-25 10:05 UTC; batch 12 added 2026-12-26. The branch is `beta.6/scoping`, ahead of its remote; nothing since 1546e98 is pushed.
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

## Batch 12 (2026-12-26): merged; and the owner's direction of the day

**Direction (his words are in the journal, bookmark `bea128ef`):** intent kept in the docket and the feature files is the
guide, not a release date; he will say when to rush; the general solution with its refactor and tests over a fix for each
finding. Models by a triage table: Opus scouts, reviews and attacks; the strongest model designs and re-architects where
that is justified, briefed from `features/USER-NEEDS.md` and the docket read as a register (`docketry parse`); effort
medium, high at need, anything above only after asking him. The layers of intent need more justification to change the
higher they stand: `DESIGN.md` and the fence, the feature files, the docket, the needs.

**Merged** (first at f96f44b) (gate: `gate-batch12.md`): u39 (a kept copy at the upgrade), u40 (another tool's hook, told),
u41 (a subagent's compaction summary in its own lane). **The whole suite on the merged head: 347 files, 6101 passed,
1 skipped, 0 failed.** u40 lacks two recordings (a nested client run was refused by the session's automatic check): they
need the owner's allowance or the tmux driver.

**u46 merged too** (the preview starts at the summary; a worker's own compaction summary is the worker's lane's; gate:
the last section of `gate-batch12.md`). **The whole suite on the merged head: 349 files, 6130 passed, 1 skipped, 0 failed.**
Asked of the owner, not answered: a fourth design, "a worker's lane is whole" (a ticket run searchable as a run, a
worker's trail counted by a search, a `--agent` worker's calls in its lane). Recordings missing: a compacted `claude -p`
worker, a worker started with `--agent`.

## Batch 13 (2026-12-26): what a search's page holds

**Ruled by the owner** ("A, as long as we finish the measurement part"; `batch13/COMMON.md` has the five parts and what
was ruled out). **S1, the one ranking function, is merged** (gate: `gate-batch13.md`; no page changed). **The whole suite
on the merged head: 353 files passed and 1 skipped (it runs only when asked), 6184 tests passed, 6 skipped, 0 failed.**
**S2 (the judge) and S4 (the reply names where else to look, and counts nothing) are merged** (gate: the second
section of `gate-batch13.md`). **The whole suite on the merged head: 356 files passed and 1 skipped, 6238 tests passed, 6
skipped, 0 failed.** **S5 waits for the owner:** the judge's first finding is that recency 0.1 takes entries a note links
to off pages (21 left, 3 came, of 944), while every other set gains; the builder recommends keeping 0.1, not yet attacked.
Also his: a folder for kept copies outside every repository; the five scenario sentences S4 changed (two with a word
added to the recorded search).

**The measurement he made a condition is done** (notes folder, `batch13/measure-one-report.md`, `design-one-report.md`,
`attack-one-report.md`): no real page holds one report twice under the ruled numbers; nobody was seen searching a report
by its task's name; what it found instead is that retention keeps a report by the door that started its helper (workflow
subagents 306 of 306, the Agent tool's 20 of 191). The design from it ("a helper's report is one entry whichever way it
was started") is attacked, BUILD WITH CHANGES, and NOT yet put to the owner.

**Designed and attacked, waiting for the owner** (notes folder, `batch13/`): install never rewrites a developer's file
(put to him, option A recommended, not answered; u39 stays as built); an imported entry's place in time (not yet put to
him). Asked and not answered: a further design, "a worker's lane is whole". Beside the designs, not briefed: D430's
recovery notes (42db6e5 back in), Codex's trust kept at uninstall, take-back and reinstall, the packet's line naming the
end of a replacement chain. The seven recommendations of the morning (bookmark `714336f9`) are withdrawn as written.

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

## The reassessment of 2026-12-26 (the owner: "is everything solid, well designed, and not piecemeal")

Eight scouts, one area each, then a verifier of the faults and an attacker of the synthesis, all Opus; nothing in the
repository changed for it. What survived is `REPORT.md` in the notes folder, `reassess-2026-12-26/`, with the scouts'
reports, `VERIFY-faults.md` and `ATTACK-synthesis.md` beside it. In short: nobody found a way the journal loses a stored
entry; of 140 rows in the scouts' maps 59 are one design, 25 converging, 36 piecemeal, 18 more than the need asks; ten
faults are confirmed that no ruling accepts (first: two projects whose remotes end in the same repository name share one
journal); the small general cures stand (a table of kinds in code, one rule for a caller's `_` keys, SQL views as the
plain-SQL promise, a worker's own id), the large rebuilds do not. Put to the owner with one open question: what 0.1 is.
No current document says; his words of 2026-11-27 are only in the journal. Section 8 of the report lists the decisions in
order and what needs no ruling.
