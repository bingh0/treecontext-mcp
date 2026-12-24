# Gate: beta.6 build batch 5 (u16-seat, u17-old-lanes, u18-journal-smalls)

Read on 2026-12-24 by a fresh reader, against `beta.6/scoping` at da39861. Branch tips: `b6/u16-seat` d585981,
`b6/u17-old-lanes` 6c2f3de, `b6/u18-journal-smalls` 7c587d1 (all three branch from 563d5bd; the base has since
moved by one commit of documents only).

| Unit | Verdict | In one line |
|---|---|---|
| u16-seat | FIX FIRST | Built as ruled, no defect found. One ruled condition has no test in the path a large store takes, and four sentences need correcting. It never had a fix round. |
| u17-old-lanes | MERGE | Built as ruled, fixed once and reviewed twice. What is left is small and is listed below to carry. |
| u18-journal-smalls | FIX FIRST | Built as ruled, no defect found. The changelog and a ruled docket row state a premise that is false for older journals, and two guards of the fold have no test. It never had a fix round. |

No unit has a behaviour defect that I or its reviewers found. Both FIX FIRST verdicts are about proof and words, and
both fix rounds are small and need no change under `src/`. If the fixers change nothing under `src/`, their new
mutant rows are RED and the docket lint count does not rise, the two units can merge on the fixers' hand-overs
without another gate round.

## What I ran, and what I did not

All of it in a scratch clone outside the repository, with the three branches merged onto `beta.6/scoping` in the
order u16, u17, u18. The repository's branches, index and working trees were not changed. (`git merge-tree
--write-tree` and `git commit-tree` left a few unreferenced objects in the object store; no ref points at them.)

- **Merge.** Each branch alone merges onto `beta.6/scoping` with no conflict. Any two together conflict in exactly
  two files, `CHANGELOG.md` and `features/DOCKET.md`. Both conflicts are two units adding lines at the same place
  (the top of "Unreleased", the end of the docket). Keeping both sides resolves them. Every other shared file
  merges by itself.
- **On the merged tree:** typecheck held at 0, lint clean, release-scan clean (1373 tracked files). Docket lint:
  139 findings against 134 on the base. The five new ones are the `[inferred]` marks of D1777, D1778, D1781 and
  D1786 and the `[not-in-design]` of D1786, which the rules allow.
- **Mutation table, counted and not run:** 1273 rows on the merged tree. For each row I counted its `find` text in
  its source file. 13 rows do not apply, the same 13 that do not apply on the base. No unit's change makes another
  unit's row stale, alone or merged.
- **Tests on the merged tree,** two commands, one at a time: twelve test files that two units share or that hold
  the new behaviour (`bench/start-reads`, `newest-plan-seat`, `old-lanes`, `typeless-summary-import`,
  `post-compact-hook`, `client-kinds`, `search-aside`, `session-registry`, `subagent-endings`,
  `release-notes-words`, `feature-guards`, `workflow-handoff`): 342 of 342. The shards `journal-orchestration`,
  `journal-workflow-reading` and `journal-handoff`: 140 of 140. The statement bound of `search-aside` holds with
  u16 and u17 together.
- **Three of the reviewers' surviving mutations, repeated on the merged tree:** all three still survive (u16 N1;
  u18 N2, the first two). Details under each unit.
- **Read:** the three briefs, the four reviews, the three hand-overs, the three diffs, and the parts of the
  coordinator's notes the briefs cite (recs-reads Part 1 items 1 and 9, Part 2 A, B, C1, C7, D, E, G; recs-turns
  Part 1 lines 71 to 77 and the lines of Part 2 that name the two items). I also read the tagged sources of
  beta.1, beta.2, beta.4 and beta.5 for how a subagent's summary was stamped then.
- **Not run:** the full suite, the full mutation table, the three-OS matrix, the instrument on a real store, any
  client. u17's two surviving mutations of round 2 I did not repeat; I rely on the review.

## Files two or more units changed

| File | Units | Merge |
|---|---|---|
| `CHANGELOG.md` | all three | conflict, keep both sides |
| `features/DOCKET.md` | all three | conflict, keep both sides, in id order |
| `AGENTS.md`, `README.md`, `src/flat-store.ts` | all three | clean (different paragraphs and functions) |
| `bench/start-reads.ts`, `tests/bench/start-reads.test.ts`, `features/DESIGN.md`, `src/server/server.ts` | u16, u17 | clean |
| `features/journal-orchestration.feature` | u16, u18 | clean |
| `src/persistence/session-registry.ts` | u17, u18 | clean (`registerSubagent` against `landsAsSideCall`) |

## u16-seat: FIX FIRST

**Built what was ruled.** D1776 carries the owner's sentence whole. The code picks the first pointer, in the order
"the session's own `/clear` chain, then the checkout, each newest first", that the search matches, and gives it the
last place unless the page already holds it. Where the candidate pool is full, the pointers preferred to the one
the pool holds are matched by a query of their own. The first scenario is the note's sentence word for word. The
second has three more steps than the note's; all three are disclosed and make it stronger. The builder's one
departure from section C1 ("fires when no own pointer is on the page") is right: the ruling says "not already on
the page", and C1's form would have kept the first fault.

**Nothing of the owner's decided silently.** The fallback to an older plan (D1777) is C1's text, is marked `[I]`
and is put to him. One thing he should hear is not under the hand-over's "For the owner": the cost figure (below,
item 2).

**Bindings.** The two scenarios are honest: each first proves that the page the words alone earn does not hold the
plan, then asks through the real query tool as the session. Hollow 0, half-lit 0, vacuous 0, narrowed 1 (the
subagent's report text is the test's own, disclosed). One binding is absent, and the hand-over counts it as 0.

**What must be fixed before the merge.**

1. *The session's own chain first, past the candidate pool, has no test.* In `query` (`src/flat-store.ts`), with
   `const first = preferred.find((id) => past.has(id))` replaced by `const first = [...past.keys()][0]`, all 13
   tests of `tests/newest-plan-seat.test.ts` pass. I repeated this on the merged tree. This is the ruled "your own
   session's first" in the only path a large store takes: on the store where the fault was measured the chapter
   ranked 163rd, far past the pool of 50. The code is right today (the reviewer's probe shows it). Fix: the
   review's probe as a test (two sessions, 60 better turns, assert first that the pool holds neither plan), and the
   mutation as a row of `tests/mutants/u16-seat.json`.
2. *The changelog headline says "now always shows your newest plan".* The same entry says later that an older plan
   is shown when the newest shares no word, and none is shown when none matches. Drop "always".
3. *The comment under D1776 repeats "about two in eighty ordinary lookups lose their third hit" with nothing
   beside it.* Add that the figure compares with the rule before, and that the built code's numbers are in the
   hand-over.
4. *D1777 names two cases where the packet and the page show different plans. There is a third:* a `/clear` chain
   that crosses checkouts (the packet reads the chain with no lane condition; the seat is the lane's). One clause.
5. *Hand-over:* "61 of 80" pages changed is a model's number; the base's own `query` gives 69. Say that `before`
   in the cost test is a model of the old rule. Add the cost figure under "For the owner".

**To carry, not this unit's to fix.** `src/server/instructions.ts:225` still tells agents "after a restart your
own chapter is in the orientation search's results". That is untrue in the case the owner accepted (a newer
decision or constraint takes the place). The next unit's brief must name this line.

## u17-old-lanes: MERGE

**Built what was ruled.** D1780 carries the ruled sentence. One function, `beforeBeta5Of`, serves every reader, and
the instrument now calls it. The rule is C7's. The reading shows in the count line, the list (as a value of
`outcome`, held at the tool by a test since the fix round), the run read, the export head, the state an export
carries, the line beside a result and the packet's run line. Nothing is written to an old row; a test compares the
registry before and after. Round 1 ran a census on a copy of a real store: 1 lane from before beta.5, 2 running
subagents not labelled.

**Nothing of the owner's decided silently.** The two exclusions beyond C7 are `[I]` in D1781 and put to him. The
status reply and the key lookup are left as they were and put to him. The changelog names the cases the rule does
not tell apart.

**Bindings.** Hollow 0, half-lit 1 (the scenarios reach the count line and the list; the other readers are held by
unit tests), vacuous 0, narrowed 1, mirror 1, unlit 2. The narrowing deserves a plain sentence: the first scenario
says "the main agent makes an ordinary search", and it is bound through a caller the server cannot place, whose
count is store-wide. A session the server can place gets a count of its own `/clear` chain only, so in daily use
old lanes show in the list (which reaches the whole store) far more often than in the count line. The stand-in for
the earlier build is this build's registration with the stamp emptied, and says so.

**To carry (none blocks the merge).**

- Round 2, N1: two clauses of D1781 have no test (`agent_id = ''` in `firstStampedSessionAt`; the moment check on
  the staging read). Two unit cases and two mutant rows.
- Round 2, N2: the read for work seen since does not use the session index. One line (`tree_id IN (SELECT tree_id
  FROM trees) AND`). 0.6 ms today; it grows with the store.
- Round 2, N3: in `features/DESIGN.md` the new sentence and `[ruled: D1780, D1781]` sit between the three
  outcomes and their own tag, so the three outcomes now read as ruled by D1780. Move the sentence and its tag to
  after `[ruled: D536, D607, D608, D611]`. The coordinator can do this at the merge.
- The hand-over (line 95) names stores of another session's recording work under the real home. Release-scan
  passes; a general phrase would do.

## u18-journal-smalls: FIX FIRST

**Built what was ruled.** Item 1: a `compaction-summary` folds into the session's earlier one of the same text with
no time limit, the first keeping its moment; a second compaction stays its own entry; import and merge land one;
no migration, no reply key. The builder found that "import and merge share the predicate" was not enough (an entry
with an id is not judged by content, and the merge kept two copies apart) and built the three reads the ruled
result needs. Item 2: each clause of rule B is in `landsAsSideCall`, each with a mutant row. The `@D1785` scenario
writes the worker's report through the real ticket door and a real export, as the brief asks.

**The owner's.** D1786 (a worker whose writer and agent id are both `worker` is not fenced) is where two ruled
sentences meet. The builder kept "workers' reports are not fenced", marked the row `[I]` and put it to him. That is
the right handling. But a premise he was given is wrong, and the unit's public words repeat it (item 1 below).

**Bindings.** The `@D1784` scenario replays the recording through what install wires and delivers the recorded
PostCompact again an hour later; its Then checks the count, the text and the first moment. Hollow 0, half-lit 1
(the scenario drives the drain alone; import and merge are unit cases, disclosed), vacuous 0, narrowed 0, unlit 2,
absent 1 (`stores merge` has no test of its own; the reviewer ran it by hand and it landed one entry).

**What must be fixed before the merge.**

1. *"No export writes an entry this newly holds back" is false for a journal that beta.1 to beta.4 wrote.* The
   insert tool began dropping a caller's `subagent-summary` kind in beta.5 (`STORE_ONLY_KINDS` is in the
   beta.5 tag and not in beta.4's; I checked). An older journal can therefore hold the main agent's own note with
   that kind, writer `main` and no agent id. Exported, then restored or merged under this build, it lands fenced: kept, but out of the default
   search. The code follows the ruled words. The sentence is in `CHANGELOG.md`, in the comment of the ruled row
   D1785 and in the header of `tests/typeless-summary-import.test.ts`. Say "no export of a subagent's or a worker's
   report", and name the exception.
2. *Two guards of the fold have no test.* I repeated both on the merged tree; `tests/post-compact-hook.test.ts`
   stays green each time.
   - `autoFoldTarget` passing `true` for `copies`. With it, a summary delivered again after a restore folds into
     the fenced copy, and no default search finds the summary at all.
   - The early return for any other kind, taken out of `compactionSummaryHeld`. With it gone, a developer's prompt
     that holds the summary's exact text, in the same session, is folded away with no time limit. This guards
     capture itself and should not rest on reading the source.
   A test and a mutant row for each (the review gives both recipes).
3. *"However late" has exceptions the public text does not name.* A summary that retention shortened or evicted,
   or one restored from a backup, can still get a second entry when delivered again. One clause in the changelog,
   unless the owner accepts the sentence as it is (item 10 below).
4. *Small:* `src/hooks/README.md:174` still names the old mechanism ("the session's capture dedup"). The
   hand-over's docket lint count is wrong (134 on the base, 136 on the branch, not 136 and 136). The hand-over's
   "nothing new refers to anything" is true of the drain, not of an import by id, where a reference to the dropped
   second copy can be left pointing at no row.

## For the owner

Every question a unit left for you, and three the reviews raised that the hand-overs do not carry. Each has a
recommendation. None of them holds a merge.

**The orientation search (u16)**

1. **When your newest plan shares no word with the search, should an older plan take the place?** As built, yes:
   the next newest plan that does share a word is shown (D1777). Your ruled sentence says only "whenever it shares
   a word"; the design it came with has the fallback. On a made-up lane of 80 lookups and 40 live plans, the place
   went to your newest plan 44 times and to an older one 36 times. Recommendation: wait for the instrument's run
   on your own store, which the coordinator makes after the merge. If an older plan shows there often, drop the
   fallback: an older plan is not what you asked to see.
2. **The cost you accepted was "about 2 in 80 ordinary lookups lose their third hit". The build's numbers are
   different, and you should have them in the same terms.** On the made-up lane: compared with the rule before,
   0 of 80 lookups lose the entry they were looking for (you accepted 2). But the place itself is taken on all 80
   pages, as it nearly was before: a page with no kept place at all would show the looked-for entry on 66 of 80,
   and both the old rule and the new one show it on 50. So the new rule costs nothing more than the old one, and
   the old one already cost 16 in 80 on this lane, not the 7 the note worked out. Recommendation: keep the ruling.
   Read the real cost from the run on your store before deciding item 1.
3. **The packet after `/clear` and the search can show different plans in three narrow cases:** after a `/branch`
   followed by a `/clear`; when a `/clear` chain crosses from one checkout to another; and for an entry whose
   writer the journal could not tell apart, which the packet may show and the search never seats. Recommendation:
   accept all three. Each follows from a ruling that stands (the `/clear` chain, the lane scope, D379), and each is
   rare.

**Old subagent lanes (u17)**

4. **Two additions to the rule (D1781): a lane that was resumed, or that has an event of its own since the first
   session of beta.5, is never called old.** Without them, a subagent that an older build registered and that
   works on across the upgrade would get the label, against your sentence that a running subagent never does.
   Recommendation: ratify.
5. **"A subagent that is running now is never given this label" still fails in three narrow windows.** A subagent
   already running while you upgrade straight from beta.4 may read "no end recorded" until its next event after a
   new session has started. One that an older build registered and that is started again while still on record as
   running reads so until its first event. And the case you already accepted: a beta.4 session resumed under
   beta.5 before any new session started. Closing them needs a write to old rows, which you ruled out. The
   changelog says the first and the third. Recommendation: accept.
6. **The status reply still counts such a lane under `not_yet_ended`** for an open run that holds one.
   Recommendation: let the unit that reshapes status add the separate count.
7. **The key lookup still says "it is live" of a leg from before beta.5 with no end.** Your ruling names the lanes
   list, run reads, export heads and the count line. Recommendation: leave it unless a report shows it; then give
   it the same words.

**The journal's two small items (u18)**

8. **A worker whose ticket names the role `worker`, or no role (D1786).** Two sentences you ruled meet here: "a
   writer that is only its agent id is fenced" and "workers' reports are not fenced". The builder kept the second,
   so such a report now lands as a report on import; before this build it was held back. A hand-made file gains
   nothing by this: it could already claim any role name. Recommendation: ratify.
9. **You were told that only a hand-made file holds a summary this rule newly fences. That is not quite so.**
   Before beta.5 an agent could save its own note with the kind `subagent-summary`. If your journal holds such a
   note and you export it, clear and restore it, or merge it into another, the note lands fenced: kept, but left
   out of an ordinary search. No subagent's or worker's report is affected. Recommendation: keep the rule as you
   ruled it (sparing such notes would also spare a forged entry), and have the changelog say this plainly.
10. **"One entry per compaction, however late" has three exceptions:** a summary that retention has shortened, one
    it has archived, and one restored from a backup can each still get a second entry if Claude Code delivers the
    summary again long after. No recording shows Claude Code doing that at all. Recommendation: leave the
    behaviour, and add one clause to the changelog.

## For the coordinator

- **Merge order and the two conflicts.** u17 can merge now. When u16 and u18 follow, resolve `CHANGELOG.md` and
  `features/DOCKET.md` by keeping both sides, with the docket rows in id order (D1776 to D1778, D1780 and D1781,
  D1784 to D1786). All new rows carry the same date, so the lint's date rule holds in that order.
- **At u17's merge:** the DESIGN.md tag (round 2, N3). Carry round 2's N1 and N2 into the next unit that touches
  `src/subagent-endings.ts`, or into a small leftovers unit.
- **The fix rounds.** Neither needs a change under `src/`. If a fixer changes one anyway, have that change
  reviewed.
- **After the merge:** the instrument on the real store, put to the owner in the terms of items 1 and 2; the full
  suite once on the merged head; the three-OS matrix.
- **The mutation table has 13 rows that apply to nothing on `beta.6/scoping`** (`fx14-return.json` 5,
  `fx17-config.json` 3, `fx18-reading.json` 2, `fx19-words.json` 2, `fx3-readers.json` 1). The release's full
  table stops at the first of them. No test catches a stale row; a guard that counts each row's `find` text in its
  source file takes seconds.
- **The instructions card** (`src/server/instructions.ts:225`) must be named in the brief of the unit that
  relabels pointers.
