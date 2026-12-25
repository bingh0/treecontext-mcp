# Gate: beta.6 build batch 8, units u24, u25 and u26

Read on 2026-12-25 by the main session on the strongest model, with no agent. Judged on the merged tree the
coordinator made, `b6/trial-batch8` (on `b6/trial-u23`, which the gate of u23 in `gate-batch7.md` passed), now at
4dc1bd6: f4527a8 and one commit of this gate, a test's binding (below). Unit u27 (dependencies) and u28 (merged) are
not judged here.

| Unit | Tip | Reviews | Verdict | In one line |
|---|---|---|---|---|
| u24-columns-retention | 383e614 | FIX FIRST, fixed; MERGEABLE WITH NOTES, notes fixed | MERGE | Built as ruled. Migration 056 moved 1,746 of 22,264 rows on a copy of this project's journal from the merged build, changed no other byte, and moves none on a second run. The red test is what D1824 means, and is now held as that. |
| u25-packet-chapter | af0c33c | FIX FIRST, fixed; MERGEABLE WITH NOTES, notes fixed | MERGE | Built as ruled; the rule's one silent cost is now put to the owner (item 11 of its hand-over). |
| u26-trail-preview | c0024ce | MERGEABLE WITH NOTES, four of five notes fixed | MERGE | Built as ruled, and narrower where a doubt is possible: every failure leaves the call whole, as before. |

The merge is of `b6/trial-batch8` as it stands. Nothing must be fixed first. The owner's list is long (22 items in the
three hand-overs); three of them he should see before the release, and they are first under "For the owner".

## What I ran, and what I did not

- **Read:** the three briefs and the batch's rules; both reviews of u24, the second of u25, the review of u26; each
  hand-over's "For the owner" and fix rounds; D1823 to D1829 and D646 as they stand; what changed on each branch
  after its last review (u24: 2030ddc, six lines of `fts-columns.ts` and the search tool's two descriptions; u26:
  seven lines of `trail-preview.ts`; u25: nothing under `src/`). The rest of the three diffs: not read line by line.
  I rely on the reviews for them, which ran each unit against copies of real stores (u24: 144 stores, every column
  of every row compared; u25: 387 chains on 14 stores against a second writing of the rule, 774 of 774 reads agree;
  u26: 124 lanes through the real server, 220 entries differ, all hand-back calls).
- **Migration 056 from the merged build**, my own probe: this project's journal copied from a read-only connection
  (SQLite's backup) into a scratch folder, opened by `b6/trial-batch8`'s build, every row compared before and after
  by a hash of its content, metadata and boundaries. Counts only:

  | | |
  |---|---|
  | schema | 54, then 56 (migrations 055 and 056), then 56 |
  | rows | 22,264 before and after, none lost |
  | rows whose column moved | 1,746: 685 from a note's to the tool column, 513 from the developer's to the tool column, 548 from a note's to the assistant column |
  | rows whose content, metadata or boundary changed | 0 |
  | first open, with both migrations | 6.6 s (230 MB, machine at a load of 10) |
  | second open | 0.4 s, no row moved |
  | `PRAGMA integrity_check` | ok |

  So the migration does on the merged tree, with u23's new kind and u25 and u26 beside it, what the reviews saw it do
  on the branch alone.
- **`tests/search-caller-recorded-3.test.ts`** on the merged tree: red as the coordinator found it; green with the
  binding below.
- **Relied on, not run again:** the coordinator's full suite on f4527a8 (5760 passed, 2 failed: flake row 8, green
  alone, and the test above); typecheck, lint, release-scan and the build clean, docket lint 169; the units' mutant
  rows RED (u24 69, u25 30, u26 15, each on its branch alone). Not run by anyone on the merged tree: the mutant rows,
  the three-OS matrix, a driven client.

## The gate's first question: a subagent's report off the default page

**It is what D1824 means, and the row says so itself:** a summary "is searched at the weight of an agent's prose,
whichever of the journal's doors wrote it, as the drain's summaries always were". A summary the Agent tool's
subagent left was always at that weight. Only the summaries the hooks door and the ticket door wrote (a workflow's
subagents, a briefed leg, a worker) stood at a note's weight, and the ruling of 2026-12-02 ends that difference. The
recorded search shows the ruling at work and nothing beside it: the worktree's main agent asks for "CSRF token
mismatch" on the default page of three; the plan and the developer's two prompts that quote the phrase now stand
ahead of the subagent's one-line summary. Nothing is hidden: the same search with a longer page returns it, after
the plan.

**So it does not hold the merge. It is the first thing the owner is shown** (item 1 below): his ruling was made on a
note, and this is its first example from a recording. Two things make the example sharper than the hand-over's
words, and he should have both. In this project nearly every report is a workflow subagent's, so the change touches
most of what his own agents search for. And the reply gives no sign that a report matched and lies below the page:
the breadcrumbs name subagents' tool calls, never their summaries.

**The binding.** The test replays a recorded call, so its page is the recording's. I did not widen that call. The
test now holds, on the recorded page, the plan and that no subagent's tool call is a hit, as before; and on the same
search asked again for a page of 20, that the lane is the same, that the summary is there and stands after the plan,
and again that no tool call is a hit. That is more than the test held before, and it names D1824. The `@D646`
scenario's binding asks for a page of 20 since the build (disclosed by the builder and both reviews): its claim is
which rows the caller is answered with, and "no tool call" is the stronger for the longer page. Its feature text is
untouched.

## What I looked for and did not find

- **A row the migration should not have moved.** By the second review's count on real stores, of the lines the store
  writes itself only gap warnings are left at a note's weight, no forged kind moved a row through the insert tool,
  and a message from another session keeps its column, marked or not.
- **Something an older build does to an upgraded store.** beta.5 refuses it and leaves the file; beta.3 and beta.4
  libraries can still insert, into the developer's column, unmarked (the second review ran all three). D1828's
  reason was corrected to that after the review.
- **A packet that got longer than its limit, or names a session.** 0 of 387 real chains over the limit, 0 of 121
  lines naming a session.
- **A report cut where its summary says something else.** 0 of 220 on the real store; the comparison is character
  for character, on the text as stored.
- **A unit in another's file.** u24 kept out of `writerTrail` and `checkpoints.ts`; the three sources merge clean;
  two test files needed both sides kept (the storage shard's definers, the hooks' import list).

## Notes for the merge and after (none blocks)

1. **u24's last source change had no reviewer** (2030ddc: the true reason in a comment, six lines of
   `fts-columns.ts`, two descriptions). The full suite on the merged tree ran with it, and its own rows were RED.
2. **u26's fix round had no reviewer either** (seven lines: the text compared as the store keeps it). Its two rows
   were RED; the other thirteen were not run again. The full mutation table before the release covers both.
3. **The reference skill still says "A subagent's whole trail"** (`src/server/instructions.ts`; u26's note 4). It is
   the documentation unit's, with the words on `role_weights` there if the reference text needs them too.
4. **The docket's order:** D1823 to D1828 are dated 2026-12-24 and stand above D1869 on the trial tree; keep that
   at the real merge (the lint's `date-order`).
5. **`run-manifest.ndjson`** changes at the full run: the scenarios of the three units and of u23.

## For the owner

The three hand-overs carry each item with its example, the case against and a recommendation. Below, every item,
with the gate's view; where I only say "as the hand-over", I read the item and have nothing to add. The gate's views
are its own; none was put to a second reader.

**To see before the release**

1. **u24 item 1: a subagent's report can fall off a short page.** Above, with the recorded example. *The hand-over's
   recommendation:* keep it, and give summaries a weight of their own if it bothers you in use. *The gate adds:* a
   line in the reply that says how many reports of the lane matched below the page would cost no ranking and would
   tell the agent to ask for more. Not designed and not attacked: an option to weigh, not a recommendation.
2. **u24 item 2: the pass mark is missed.** Between 2 and 6 of 80 lookups left their page, against a mark of 2; 4 to
   7 came on; the entry looked for stood first more often. With the push for newer entries off, none left, in any
   of three measurements on three journals. *The gate's view:* accept. The mark was set to catch a ranking that
   loses what it should find, and what moved here is the order among near-equal rows once the reports left the top.
   The case against stands as the hand-over puts it: a mark passed by explaining is no mark. If you accept, say
   whether the mark stays at 2 for the next change to ranking.
3. **u25 item 8: the packet's new line can send the agent to an entry that is itself out of date.** In real stores
   104 of 121 such lines name an entry that was replaced since, mostly in sessions that had ended. The line says
   "read it before you resume" and does not say that. *The gate's view:* the reviewer's, a few words on the line
   ("itself replaced since"), as the first follow-up and inside beta.6 if a unit is open in `checkpoints.ts` anyway
   (u31 and u37 are based there).

**To ratify or rule, none urgent**

u24 (hand-over items 3 to 7, and the reviews' choices):

4. 22 old rows that look like reports stay the developer's words (item 3): as the hand-over, record that shape first.
5. An old report brought in later by an import, a restore or a merge is searched as the developer's words again
   (item 4): the hand-over's (c), in a small later unit. The same unit takes item 7.
6. A scenario for the notices, D1825 (item 5): add it; its text is in the hand-over.
7. D1827, D1828 and D1829 are the unit's readings and wait for your word (item 6).
8. Two lines the journal writes about an imported run keep a decision's weight (item 7): rank them with the notices,
   in the unit of item 5 here.
9. A harness's own `openRun` or `closeRun` is a notice, an agent's through the tools is not; and a program that
   inserts a summary through the library and names no writer now writes a note (the reviews' choices 5 and 10):
   accept both, they follow from reading the door and never the caller's word.
10. The new kind `archive-notice`, a label to filter by (choice 8): accept.

u25 (hand-over items 1 to 11):

11. A session's own plan leaves its packet when the session itself closes the other session's entry (item 11): keep
    the rule, as both the builder and the reviewer say. It is the one place where the loss is silent.
12. The bookmark request does not follow the rule yet (item 1): the small later fix, as the hand-over.
13. Items 2, 3, 6 and 9 (a deleted replacement; a plan the session closed itself; an older plan after a newer one is
    closed; pointers from before beta.1): ratify as built.
14. The kind of the replacing entry on the line, and what gives way at the limit (items 4 and 5; D1831, D1833): keep.
15. A tidied decision ahead of the session's live chapter (item 7): keep, with the builder; the older question,
    whether a packet shows a chapter and a decision both, is yours to take up or not.
16. What gives way at the client's cap (item 10): a unit of its own, older than this one.

u26 (hand-over items 1 to 4):

17. "The same report" is the same characters, and the summary must be in the same reply (items 1 and 2; D1836
    narrows D1835, which is `[V]`): accept both as a narrowing. A looser match can show a preview beside a summary
    that says something else.
18. The words of the line, with two lengths (item 3): keep.
19. "Whole" in D1835, where D1624 holds part of some rows back on every read by id (item 4): leave both rows.

**The docket.** `[I]` rows waiting for a word after these: D1827 to D1829, D1831 to D1833, D1836, D1837. The
scenarios added: three by u24 (two in `journal-recall.feature`, one in `journal-storage.feature`), those of u25 in
`journal-reorientation.feature`, three by u26 in `journal-workflow-reading.feature`.

## For the coordinator

- Merge `b6/trial-batch8` (4dc1bd6) into `beta.6/scoping`; then, by the state file's order, u30 and u35 after u23,
  u31 and u37 after u25.
- The full suite ran on f4527a8; 4dc1bd6 changes one test file, run alone and green. One full run after the next
  units are merged covers it.
- For the release notes, from the probe: the first start after the upgrade took 6.6 s on a journal of 230 MB.
