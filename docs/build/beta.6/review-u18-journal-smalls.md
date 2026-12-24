# Review, round 1: u18-journal-smalls

Branch `b6/u18-journal-smalls` at `7c587d1`, against `beta.6/scoping`.

VERDICT: MERGEABLE WITH NOTES

Both ruled behaviours are built as ruled and hold on recorded input. Six notes, none blocking. N1 needs the owner's
eye, because a premise he was given is wrong and the changelog repeats it.

## Findings

### N1. "No export writes an entry this newly holds back" is false for a journal beta.1 to beta.4 wrote (D1785)

`CHANGELOG.md:6`, the `#` comment of D1785 in `features/DOCKET.md`, `tests/typeless-summary-import.test.ts` header.

`STORE_ONLY_KINDS`, which makes `treecontext_insert` drop a caller's `subagent-summary`, first ships in v0.1.0-beta.5.
At v0.1.0-beta.4 the insert tool (`src/server/server.ts:503-541`) drops the stamp keys and the store-only sources and
leaves `kind` alone. Migration 029's header already names this case ("a caller marked `subagent-summary` is the
caller's word"). So an older journal can hold the main agent's own note with that kind, writer `main` and no agent id.

- Reproduction (probe, the row composed in the shape read from the beta.4 door; beta.4 itself was not run): insert
  `{kind: 'subagent-summary', _writer: 'main', _writer_src: 'self', _door: 'tools'}`, export whole, then import as a
  restore and as a handoff. Both land `client-side-call`. A namespace merge does the same. At the base,
  `landsAsSideCall` returns false for this row (read, not run).
- Effect: after export, clear and restore, that note is out of the default search. It is not lost.
- The code follows the ruled words, so this is not a defect in the build. The brief's premise ("a hand-made file
  only: no export writes one") is what is wrong.
- Fix: in the changelog and the docket comment say "no export of a subagent's or a worker's report", or name the
  exception. Add it to "For the owner". Recommendation: keep the rule. The alternative is to spare a row whose source
  is not `auto-capture` (migration 054 asks for that label), which also spares a forged entry that omits the label.

### N2. Two parts of the fold are bound by no test

Hand mutations against `tests/post-compact-hook.test.ts`, whole file, all 12 tests stayed green:

| Mutation in `src/flat-store.ts` | Result |
|---|---|
| :805, `autoFoldTarget` passes `true` for `copies` | SURVIVOR |
| :846, the early return for any other kind removed | SURVIVOR |
| :849, `_handoff_file IS NULL` removed | SURVIVOR (redundant, see below) |

- The first is a claim made in the code comment and in `AGENTS.md` ("the drain reads this store's own summaries
  alone"). With it broken, a redelivery after a restore folds into a fenced copy and no default search finds the
  summary at all. Test: restore a summary, insert the same one an hour later, expect an unfenced
  `compaction-summary` beside the fenced copy (my probe saw exactly that on the built code).
- The second guards every other captured row. With it broken, a developer's prompt that pastes the summary's text into
  the same session is folded away for good. Test: insert a summary, then a `user` row of the same text 9,000 s later,
  expect two rows (the built code is right: my probe saw no fold).
- The third clause does nothing: a handoff lane keeps `_writer` under the claims, so `_writer = 'claude-code'` is
  already false there. Drop it, or leave it.
- Fix: the two tests, and a row for each in `tests/mutants/fx20-postcompact.json`.

### N3. An import can now leave a reference to the dropped second copy

`src/flat-store.ts:4970`. The hand-over says "nothing new refers to anything". That is true of the drain, not of an
import by id. Probe: a file with both copies and a chapter whose `refs` names the second one. After import the chapter
keeps the id and no row has it. Before this unit the id led to a row, but a fenced one, so what a reader loses is
small. Fix: say it in the hand-over under "What hangs on the first row". No code asked for.

### N4. "However late" has exceptions the public text does not name

The hand-over discloses that a summary retention shortened or evicted, or one restored from a backup, can still get a
second entry. `CHANGELOG.md:5` and the README say "however late it comes" with no exception. I reproduced the restore
case. I did not reproduce demotion (my probe's row was not demoted); the code supports the claim, since a demotion
re-stamps the fingerprint from the shortened text. Fix: one clause in the changelog, or the owner accepts it as is.

### N5. The hand-over's docket lint count is wrong

It says 136 findings on the base and on the branch. Measured with `docketry lint features/DOCKET.md --corpus
features`: 134 on the base, 136 on the branch. The two new ones are D1786's `[inferred]` and `[not-in-design]`, which
the rules allow. Fix: correct the number.

### N6. `src/hooks/README.md:174` still names the old mechanism

"The same event delivered twice is one row (the session's capture dedup)". The builder updated the same sentence in
`src/hooks/post-compact.ts` and not here. Fix: one line, citing D1784.

## Boundary inventory

| Door | Foreign party | Where the test's input comes from |
|---|---|---|
| PostCompact hook, then the drain | Claude Code | recorded (2.1.332 `sidecall-compact`). The redelivery is the recorded payload sent again. No recording shows Claude Code doing that, as the notes say |
| Import, restore | a teammate's or an older build's file | hand-written nodes for D1784. For D1785, a real export with one forged entry added, on purpose |
| Namespace merge | another namespace of the store | composed rows, the kind set by SQL, as an earlier build left them |
| `stores merge` | another store | no test in the unit; I ran it (below) |
| Writers of a summary | Claude Code, Codex CLI, the hooks door, the ticket door | recorded for subagents and workflows; hand-written hook payloads for the briefed leg; a plain command for the worker |

Who listed the domains: the summary writers were listed by the builder, from a search of `src/`. I repeated the search
and found the same writers: the SubagentStop stage, `retireWorkflowLane`, `retireHooksLeg`, `retireWorker`, and
imports or merges of those. The list covers this build only, which is how N1 was missed.

## The rungs

| Rung | What ran |
|---|---|
| Far side, against the client's own record | The recorded session replayed through the installed hooks: 2 compactions, 2 summaries at 10,000, none added at 13,600. No census against a real redelivery: none is recorded |
| Real rows through the doors | Probe: the recorded session's store with a second copy composed, exported whole, then imported by handoff and by restore: 14 landed, 1 already present, one entry per compaction |
| `stores merge`, which the hand-over lists as untested | Probe: a source with two copies and a second compaction: 2 imported, 1 skipped as duplicate |
| Mutation, the unit's rows | 21 of 21 RED, with `--all`. No row aimed at the three changed source files has a stale `find` |
| Mutation, mine | 7 rows: session, tree, held row's kind and first moment RED; the 3 in N2 survived |
| Tests that name what changed | 61 files, 1495 of 1495. Import, handoff and merge files with the namespaces shard: 12 files, 141 of 141 |
| Typecheck, lint, release-scan | clean, after my probe file was removed |
| Not run | the full suite, the full mutation table, `--changed` (236 rows), other systems, a beta.4 build, a ticket worker run by a real client |

## Against the brief

- **Item 1.** Matches the ruled words. The first moment is kept, a second compaction stays its own entry, and there is
  no migration and no reply key. The scenario says "its first PostCompact", since the recording holds two, and its
  Then is stricter than the draft.
- **Item 2.** Each clause of rule B is there and has a row. The worker's report in the scenario comes from the real
  ticket door and a real export.
- **D1786 (`worker`/`worker` not fenced).** Two ruled sentences conflict for this one name. The builder kept "workers'
  reports are not fenced", marked the row `[I]` and put it to the owner. That is the right handling, and I agree with
  the recommendation to ratify.
- **The changed test in `tests/workflow-handoff.test.ts`.** A consequence of the ruling (no agent id is fenced). It
  asserts the new landing and still covers the count.
- **Not per client for ticket workers.** Accepted: `retireWorker` writes from the registration, whatever ran.
- **Outside the brief.** Nothing. `laneReach`, `seatOwnChapter`, `subagent-endings.ts` and `registerSubagent` are
  untouched. No private identifier in the diff.

## Counts for the new bindings

hollow 0, half-lit 1 (the `@D1784` scenario drives the drain alone; import and merge are unit cases, as the builder
says), vacuous 0, narrowed 0, unlit 2 (N2, the first two), absent 1 (`stores merge` has no test; it worked when I ran
it), mirror 0.

The worktree is clean and HEAD is unchanged.
