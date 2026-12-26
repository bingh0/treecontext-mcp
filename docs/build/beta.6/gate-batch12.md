# Gate: beta.6 build batch 12, units u39, u40 and u41

Read on 2026-12-26 by the main session on the strongest model, with no agent. Branches `b6/u39-kept-copy` (df45eb4),
`b6/u40-other-hooks-told` (7c8ee3b) and `b6/u41-compaction-summary-lane` (99e9071), each from c6e82c5, each reviewed
MERGEABLE WITH NOTES and its notes fixed by a third agent. All three build what the owner ruled on 2026-12-26.

| Unit | Verdict | In one line |
|---|---|---|
| u39-kept-copy | MERGE | An install over one that left no record keeps a copy of each file it replaces whose bytes differ, and stops where no copy can be made. Run against the published beta.5. |
| u40-other-hooks-told | MERGE | The real plugin does cut treecontext's answers (a query answer of 18.8 KB reached the model as 333 bytes, real Claude Code 2.1.358). Doctor's row and the one line are built. Two recordings the brief asked for were not made. |
| u41-compaction-summary-lane | MERGE | A subagent's compaction summary is its own lane's, the main search counts it, and a hit on any compaction summary is a preview. Two things it left are a follow-up unit, below. |

## What I read and ran, and what I did not

- **Read:** the three builders', reviewers' and fixers' results; the source diff of u39 whole and of u40's hooks, doctor
  and session start; the "For the owner" sections of the three hand-overs. **Not read:** u40's `src/other-hooks.ts`
  (215 lines), u41's source, any test. I rely on the reviews, each of which ran the built program in a throw-away home
  and mutated the fixes by hand.
- **Merged** in a trial worktree on 27feacc (head d7697ff). Conflicts, all of two units adding at the same place, resolved
  by me: the docket's end (rows kept from all three; D1895 to D1897 stand after D1910), one constraint line and one dated
  line of `features/DESIGN.md` (both clauses kept), and `CLAIMS_TODAY` in `tests/feature-guards.test.ts` (15 on the base,
  two from u41, four from u40: 21).
- **Ran on the merged head:** typecheck, lint, the two guard files; the docket lint with the corpus, 213 findings
  (206 on the base and one for each of the seven `[I]` rows); **the whole suite: 347 files, 6101 passed, 1 skipped,
  0 failed.** The run manifest gained nine scenarios and lost none.
- **Not run by anyone:** Windows, macOS, a full mutation table, a driven Claude Code session for u39 or u41.

## What the builders could not do

- **u40: two recordings are missing.** A status answer over 4,096 bytes with the real plugin, and the plugin disabled or
  its matcher narrowed, live. The builder's first run of a nested Claude Code used `--permission-mode bypassPermissions`
  inside its sandbox; the session's automatic check then refused two more runs and the builder stopped, as it should.
  "Replaced" is therefore shown by a real recording for a query alone (one half-lit binding), and doctor's steps for the
  two ways to choose rest on the design's and the attack's earlier runs. To close: the owner allows a nested run, or the
  recordings are driven through tmux.
- **u41's reviewer left a probe file** it was not allowed to delete; the fixer moved it out. It was in no commit.

## For the owner

1. **u41: the preview shows the wrong part.** Claude Code writes its working notes (`<analysis>`) before the summary; in
   two of five recorded summaries, and in the reviewer's run, the 1,000 characters hold nothing of the plan. The
   hand-over recommends starting at `<summary>` "in a later unit". *The gate's view:* now, as a follow-up unit of this
   batch: a preview that shows none of what it previews does not meet the ruling.
2. **u41: a headless worker's own compaction summary is still found by the session that started it.** Left because the
   ruling named subagents. *The gate's view:* the same rule, in the same follow-up unit; workers are this release's
   subject.
3. **u41: D1908 narrows D1613, which you ratified (D1700):** a subagent's summary carries the subagent as writer, not
   `claude-code`; the hit still says Claude Code wrote the words. Without it "in its own lane" is not true. *Accept.*
4. **u40: the line is said once for good,** also when another tool interferes a year later; doctor says it then. *Leave.*
5. **u40: for context-mode there is no narrow choice:** its hook ships in the plugin, so whole answers mean turning the
   plugin off. The row says so. Worth asking that project for an exception per server.
6. **u40's readings, `[I]`:** an answer counts as replaced where it is under half as long and lacks its first 200
   characters; nothing is said before the second sighting; the main agent's calls only.
7. **u39: after going back to beta.5 and forward again** install copies all fifteen files once more and calls them
   edited (D1762's words, unchanged; the README says it). And an unreadable script is replaced with no copy, as before.
8. **u39: an edit inside treecontext's own block in a global `AGENTS.md` or `GEMINI.md`** is replaced with no copy, as
   before. It goes to the design "install never rewrites a developer's file", with u39 itself.

**The docket.** `[V]` on the ruling of 2026-12-26: D1890, D1895, D1905 to D1907. `[I]` waiting for a word: D1891, D1892,
D1896, D1897, D1908 to D1910.

## For the coordinator

- The follow-up unit (items 1 and 2) is to be briefed.
- The worktrees `wf_bfeb4b46-abd-1` to `-3` and `gate12` and their branches are merged: remove them with the others.

## Added the same day: unit u46-summary-preview-workers

Branch `b6/u46-summary-preview-workers` at 4440813, from e1f7d67; reviewed MERGEABLE WITH NOTES, fixed by a third agent.
It builds items 1 and 2 above, by the coordinator's reading of the ruling: every row is `[I]` (D1911 to D1913).

| Unit | Verdict | In one line |
|---|---|---|
| u46-summary-preview-workers | MERGE | A compaction summary's preview opens with the summary itself, and a worker's compaction summary is kept in the worker's lane. Run through the real ticket door on the base and the branch. |

- **Read:** the builder's, reviewer's and fixer's results and the hand-over's five questions. **Not read:** the source.
- **Merged** in the trial worktree with no conflict (head 1d0fa62). Typecheck and lint clean; the docket lint 216 (213 and
  the three `[I]` rows). **The whole suite: 349 files, 6130 passed, 1 skipped, 0 failed.**
- **The review's one new fault, fixed:** after a store merge a worker's tool calls were counted as "compaction summaries
  of workers"; a trail is now a worker's only where the registry holds that worker.
- **The brief's "found by its run's read" is not met,** and was not so before: a run started with `treecontext run` holds
  none of its worker's captured entries in its read or its search.
- **No recording exists** of a real `claude -p` worker being compacted, nor of one started with `--agent`: the scenario
  uses a recorded headless session that held no ticket, with the agent type put on by hand (one half-lit binding).

**For the owner, beside accepting D1911 to D1913.** Three gaps the unit met and did not close, all older than it; each
agent recommends a small later unit. *The gate's view:* they are one subject, a worker's lane being whole, and a design
of its own beside the three under way: a run of the ticket door is not searchable as a run (the reply says "every lane of
it" and finds the opening line); a search counts no match in a worker's trail (D553 speaks of subagents); a worker started
with `claude -p --agent <name>` has its tool calls filed in the child's own session, outside its lane.
