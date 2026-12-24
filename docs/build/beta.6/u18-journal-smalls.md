# u18-journal-smalls: hand-over

Branch `b6/u18-journal-smalls`, from `beta.6/scoping`. No migration, no reply key.

## Built

1. **One summary per compaction (D1784).** `compactionSummaryHeld` (src/flat-store.ts:843): the oldest row of the
   same tree, session key and fingerprint that is a `compaction-summary`, no time limit. Read in three places:
   - `autoFoldTarget` (:805), the drain's insert: this store's own summaries only. The window anchor path still
     runs when it finds nothing, so nothing that folded before stops folding.
   - `isDuplicateInTree` (:729), the merge and an id-less import: also a copy landed as a side call. It returns
     before the D1175 keep-apart, which would otherwise keep a source's two copies.
   - `importJson` (:4970), before the insert: an entry with an id is not judged by content (D164), so the ruled
     rule needed its own check. A second copy is counted `alreadyPresent`.
   A copy landed as a side call is recognised by the file's claimed kind (handoff), or, after a restore or a
   merge, by being a `claude-code` side call with no agent id. The summarizer's own stop has the same text and an
   agent id, so it is never taken for the summary.
2. **Typeless imported summaries (D1785).** `landsAsSideCall` (src/persistence/session-registry.ts:209): rule B,
   as ruled. A writer or agent id that is not a non-empty string counts as absent.
3. **D1786, my choice.** `worker`/`worker` is not fenced (see "For the owner").

What hangs on the first row: its moment stays (tested), its kind stays `compaction-summary` (not fenced). The drain
writes nothing for the second delivery, so nothing new refers to anything there. An import by id is different: the
second copy is dropped, so a reference the file holds to it (a chapter's `refs`, say) is left pointing at no row
(review N3; before this unit it led to a fenced row).

## Who wrote the list of summary writers

I did, from a search of `src/` for `SUBAGENT_SUMMARY_KIND` and `subagent-summary`. It matches the brief's list.
tests/typeless-summary-import.test.ts writes each through its own door, exports the whole journal and imports it
by handoff and by restore:

| Writer | How the test writes it |
|---|---|
| plain Agent-tool subagent (drain) | recordings: Claude Code 2.1.319, Codex CLI 0.167.0, r-legs-gp |
| workflow subagent, default and named type | recordings 2.1.328 |
| briefed leg (hooks door) | hooks run with hand-written payloads, the brief written through the library |
| ticket-door worker | `spawnWorker` with a plain command; roles builder, main, worktree:x, claude-code, treecontext, worker |
| imported, exported again | second hop of a worker's report |

All land as summaries. A second hop works because the export lifts `_writer` and `_writer_agent_id` out of the
claims (`exportProvenance`). Not run per client for ticket workers: `retireWorker` reads the registration alone,
whatever command ran. Antigravity CLI has no subagent stop, so its only summary writer is the ticket door.

## A test I changed

tests/workflow-handoff.test.ts, "a summary with no writer's agent id is counted": it imported a hand-edited file
with `_writer_agent_id` deleted and expected a summary. Under D1785 that entry lands fenced. The test now
asserts that, then puts the kind back by SQL (a store an earlier build left) so the count of an id-less row is
still covered. That store is composed, not produced by an earlier build.

## Tried and rejected

- Folding only inside `autoFoldTarget`: the import of entries with ids never reaches it.
- Matching every `client-side-call` of the same text as a copy: it would fold the summary into the summarizer's
  stop.
- Reading side-called copies in the drain's fold: an imported or merged row never answers the drain's "already
  written" read.
- A D1786 row that `amends D1785` under `[I]`: the docket lint calls that a rewrite of a `[V]` row.

## What surprised me

- A merge and a restore land a compaction summary as `client-side-call`, so the kind alone does not identify a
  copy afterwards.
- Before this build a worker with the role `worker` (or a ticket with no role) already had its report fenced on
  import.

## Choices a reviewer may question

- D1786 departs from the letter of rule B ("equals its agent id") to keep "workers' reports are not fenced".
- The restore clause (`claude-code`, no agent id) is wider than "compaction summary": a fenced legacy
  `internal-summary` with no agent id and the very same text in the same session would also count as the copy.
- D1784 and D1785 are dated 2026-12-24, the day of entry, because the docket lint refuses a date earlier than the
  row above. The comments give the ruling's date.

## Claims of the notes that were wrong or short

- C5 and B line 10, "The import and the merge share the predicate": sharing it is not enough. The import does not
  consult the content predicate for an entry with an id, both doors store the summary as a side call, and the
  merge's D1175 keep-apart kept the two copies.
- C9, B line 14 and the draft's attack ("no real typeless summary that rule B fences"): a ticket-door worker of
  role `worker`, or of no role, is one (fenced already before this build).
- C9's line numbers for `landsAsSideCall` had moved.

## Tests run

All passed, one command at a time:

- tests/post-compact-hook.test.ts, client-kinds, typeless-summary-import: 60 of 60.
- Shards journal-orchestration and journal-handoff with feature-guards and release-notes-words: 123 of 123.
- Shards journal-runs, journal-workflows, journal-workflow-continuity: 206 of 206. journal-storage: 39 of 39.
- The files naming the changed functions or writing summaries through an import or merge (dedup, stores merge,
  import cycles, handoff cli and path, run export, key lookup, retention, held events, codex turns and others):
  all green after the one test change above and `npm run build` (import-cycles needs `dist/`).
- `npm run typecheck`, `npm run lint`, `npm run release-scan`: clean.
- Docket lint: `findings: 134` on the base, `findings: 136` on this branch. The two new ones are D1786's
  `[inferred]` and `[not-in-design]`; D1784 and D1785 have none.
- Not run: the full suite, the full mutation table, the three-OS matrix.

## Revert checks

With `src/flat-store.ts` and `src/persistence/session-registry.ts` at the base, 15 of the 60 new-file tests went
red: every D1784 unit case, the D1785 clause cases that were new, and the two role-`worker` cases. Restored.

## Mutants

21 rows run, 21 RED (tests/mutants/fx20-postcompact.json: the fold's time limit put back, the fingerprint
dropped, the import, merge and side-called-copy clauses; fx20-fence.json: each clause of rule B in turn). The
D1619 row whose `find` named the old line was re-aimed. `--changed beta.6/scoping` selects 236 rows and was not
run.

## Bindings

Two new scenarios. hollow 0, half-lit 1, vacuous 0, narrowed 0, unlit 0, absent 0, mirror 0. Half-lit: the
`@D1784` scenario drives the drain's door only; the import and merge halves are unit cases. The forged entry in
the `@D1785` scenario is hand-written on purpose (no export of a subagent's or a worker's report writes one; see
"For the owner" 3 for the one older note that does); the worker's report is a real one.

## Not done

- A summary that retention demoted has its fingerprint taken from the stub, and one evicted is gone: a delivery
  after either lands again. Not tested.
- After a restore into a cleared store, a redelivery more than five minutes later adds an unfenced entry beside
  the restored, fenced copy.
- `stores merge` was not tested on its own; it uses the same copy body as the namespace merge.

## For the owner

1. **A worker named `worker` (D1786).** Rule B fences a writer that is only its agent id, and a ticket-door
   worker's agent id is `worker`. I left such reports unfenced. Recommendation: ratify.
2. **A redelivery after demotion, eviction or a restore** can still make a second entry, so "one entry, however
   late" has these three exceptions; the changelog and the README now say so. No recording shows Claude Code
   delivering a summary again at all. Recommendation: leave the behaviour; each needs a delivery long after the
   compaction on top of a rare event.
3. **A premise you were given is not quite so: not only a hand-made file holds a summary D1785 newly fences.**
   Before beta.5 an agent could save its own note with the kind `subagent-summary`. Such a note (writer `main`, no
   agent id), exported and then restored, imported or merged, lands fenced: kept, but left out of an ordinary
   search. No subagent's or worker's report is affected. Recommendation: keep the rule as you ruled it (sparing
   such notes would also spare a forged entry); the changelog now says it.

## Fix round (after review round 1 and the batch 5 merge gate)

A new agent. No code changed. One file under `src/` changed: `src/hooks/README.md`, the sentence on the
`PostCompact` hook, which still named the old mechanism (gate item 4, review N6).

- **The premise (gate item 1, review N1).** "No export writes an entry this newly holds back" now reads "no export
  of a subagent's or a worker's report", with the older note named: `CHANGELOG.md`, the comment of D1785, the header
  of `tests/typeless-summary-import.test.ts`, and "For the owner" 3. I checked that `STORE_ONLY_KINDS` is in the
  beta.5 tag's `src/` and not in beta.1's or beta.4's. I did not run an older build. D1785's `resp` is unchanged.
- **Two guards of the fold (gate item 2, review N2).** Two tests at the end of `tests/post-compact-hook.test.ts`,
  through the installed hooks and the drain: a redelivery after a restore is an unfenced entry beside the fenced
  copy; a prompt with the summary's exact text is kept. Each has a row in `tests/mutants/fx20-postcompact.json`
  (`copies` passed as `true`; the early return for other kinds taken out), run by name: 2 RED, 0 survivors.
- **The exceptions to "however late" (gate item 3, review N4).** One clause in `CHANGELOG.md`, `README.md` and
  `AGENTS.md`. The restore case is now tested; demotion and eviction still are not.
- **Small (gate item 4, review N3, N5).** The docket lint counts and the sentence on references, corrected above.
- **Rejected:** dropping the redundant `_handoff_file IS NULL` clause (review N2, third row). It changes no
  behaviour, the review allows leaving it, and a change to `src/flat-store.ts` would need another review.
- **Run:** post-compact-hook, typeless-summary-import, release-notes-words and feature-guards (63 of 63);
  typecheck, lint, release-scan clean; docket lint 136.
- **Not done:** no full suite, no full mutation table, no `--changed` run.
- **Bindings added:** 2 tests. Unlit 2 (review) is now 0. hollow 0, vacuous 0, narrowed 0, mirror 0.
