# Where the beta.6 build stands (kept by the coordinator; read this first after a /clear)

Written 2026-12-25 07:25 UTC. The branch is `beta.6/scoping`, ahead of its remote; nothing since 1546e98 is pushed.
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
| u23 interrupted turns | `b6/u23-interrupt` e18036b | **waits for its gate**; three reviews read |
| u24 columns, retention, migration 056 | `b6/u24-columns-retention` | 383e614; both reviews read, notes fixed; **the gate of batch 8** |
| u25 the packet keeps its chapter | `b6/u25-packet-chapter` af0c33c | reviews passed, notes fixed; **the gate of batch 8** |
| u26 a report once in a lane | `b6/u26-trail-preview` c0024ce | review passed, notes fixed; **the gate of batch 8** |
| u27 dependencies | `b6/u27-dependencies` 46656fb | reviews passed. Merge only while no agent runs: every worktree links the main checkout's `node_modules`, and the merge needs `npm ci`. `DESIGN.md` line 698: 2.6.0 is the lowest version accepted |
| u30 install fixes | `b6/u30-install-fixes`, based on `b6/base-u23` | both reviews read; the second one's notes are being fixed on a98dd46; merges after u23 |
| u31 nothing imported adds a line to the packet | `b6/u31-packet-lines` faa381f, based on u25 | review passed, notes fixed; merges after u25 |
| u37 an entry with an impossible date | `b6/u37-odd-dates`, based on u31 | building |
| u32 the upgrade's words | `b6/u32-upgrade-words` 0bdb880 | review passed, notes 1 to 6 fixed; note 7 (going back to beta.5 in mid-session) is for the gate |
| u34 test debt | `b6/u34-test-debt` | building |
| u35 other tools' hooks are left alone | `b6/u35-other-hooks`, based on u30 | starts by itself when u30's notes are fixed; merges after u30 |
| u36 a subagent's compaction never moves the session | `b6/u36-compaction-lane` 24d4e69 | built but for part 5, first review running. Part 5 (a start that claims a recovery note settles the older ones) would change D430, ratified: for the owner, recommended yes; the change is 42db6e5, taken out by c9678e0 |
| u29 the status reply's shape | brief in `batch9/` | launch when batches 7 and 8 are merged |

The workflows go on by themselves after a `/clear` and write their reviews to this folder, uncommitted: commit them as they come.

## The queue for the strongest model, in this order

1. **The gate of u23**, one fresh agent or the main session itself. Read `review-u23-interrupt-3.md`, the hand-over in the branch and
   `gate-batch7.md` (its form is the model); append to that file. The merged tree is ready: branch `b6/trial-u23` (e42c9f0), built, with
   typecheck, lint, release-scan, the guards and both units' own tests green, docket lint 159. It must answer whether an unreadable
   client version gets `Interrupt` wired.
2. **The gate of batch 8**, u24 with u25 and u26: write `gate-batch8.md`. u24 is the one with a migration. The merged tree is ready: branch
   `b6/trial-batch8` (f4527a8), on top of `b6/trial-u23`: typecheck, lint, release-scan and build clean, docket lint 169. The full suite on it:
   5760 passed, 2 failed. One is flake row 8, green alone. **The other is u24's and is the gate's first question:**
   `tests/search-caller-recorded-3.test.ts` asserts that a main agent's search for "CSRF token mismatch" finds the subagent's summary "CSRF token
   mismatch seen."; with u24 the default page of three holds the plan and two prompts that quote the words, and the summary is off it. It
   fails on u24 alone, and neither its builder nor its reviews ran it. It is the weakness in item 1 of u24's "For the owner", and the
   `@D646` scenario met it too, where the builder gave the binding a page of 20. Is a report that falls off the default page what D1824 meant,
   or a harm the owner must be shown before it merges? Nothing was changed to make it pass. Two test files needed more than keeping both
   sides (the storage shard, `hook-imports.test.ts`). If both gates pass and that question is settled, that tree
   is what is merged.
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
4. **The read lists owed to the owner:** `gate-batch6.md` (13 items) and `gate-batch7.md` (11 questions).

## With the owner now, not answered

1. How a developer learns that another tool's hook interferes: A README, B doctor, C one line and doctor, D C and an editing command.
   Recommended: C, with three changes (run the real plugin first; once per machine; "keep both" as a choice).
2. Where a subagent's compaction summary is found: A its own lane, B both, C the hidden copy only. Recommended: A, with a bounded preview.
   Narrows D1640, D1617 and D374/D429.
3. Whether to push a branch of u22 and u28 alone and run the three-system matrix on it (about 70 minutes). Not the whole of
   `beta.6/scoping`: the brief of u31 tells how the released build's packet can be forged, and the fix is not out.

Never push without his yes.

## Then

Merge in this order as gates and reviews pass: u23, u30, u35; u24, u25, u31, u37, u26; u32, u36, u34. The full suite once for each batch.
Then u29, the two designs if ruled, the documentation unit (its brief is the table of `7-docs-verified.md`), u27 when all is quiet, the
full mutation table, the outside gate, smoke tests, the version, the release. The worker skills' formal scope has not started: remind the
owner at each batch.
