# Review: u7-prefix-ids (beta.6 batch 2), round 1

Branch `b6/u7-prefix-ids` at `67db0ea`, against `beta.6/scoping`. Reviewer: a workflow agent, read-only. I wrote no
tracked files. Each probe edit was reverted with `git checkout`. Afterwards `git status` was clean and HEAD was unchanged.

VERDICT: MERGEABLE WITH NOTES

## 1. Boundary inventory (from reading only)

| Door | Foreign party | Stand-in input and where it comes from |
|---|---|---|
| `treecontext_export` `node_id` (server.ts:2153-2163) | the calling agent, over MCP | Ids made by the store's own insert. For the ambiguity case, the test renames one row's id with raw SQL (hand-written setup, said in a comment). |
| `treecontext_export` `session` (server.ts:2198-2212) | Codex CLI session ids, through the hooks | Recorded: three Codex 0.167.0 fixtures (`tests/fixtures/codex-hooks/0.167.0/headless-session`, `file-edit`, `subagent`), replayed through the real session-start hook. In `export-prefix.test.ts`, the ids are typed in by hand but copied from those fixtures. |
| Worker client sessions (`json_each(client_sessions)`) | Codex worker started by the ticket door | Recorded: D410's Given and When (worker.ndjson). The unit test rows are hand-written. |
| SQLite planner | SQLite | Run: EXPLAIN QUERY PLAN on a store that `FlatStore.open` migrated. |
| delete, `supersedes`, `refs` | unchanged doors | Only guards. |

Who listed the cases behind each "every" or "never":
- "never a prefix for delete, merge, supersedes and refs": the owner's ruling, which named the four doors. The code
  leaves all four untouched. The tests check delete, `supersedes` and `refs`; merge has no test.
- "every character outside `[0-9A-Za-z-]` takes the whole-id path": a regex (id-prefix.ts:22). Probe F turned 8 tests red.

## 2. Each rung's own catch

- **Census against the foreign system's own record: ran.** I read the `session_id` of every Codex 0.167.0
  fixture. Exactly three share `01a1c284`: `-1866`, `-b224` and `-e515`. Two more start `01a1c285`, so 8 characters
  are not enough for those two either. That supports the builder's claim and the ruling's "about 13".
- **Mutation: ran.** The builder's 8 rows went red in the builder's own run; I did not re-run them. I ran 9 probes of my
  own against `tests/server/export-prefix.test.ts`:
  - A: the session read used the characters given, not the resolved id. Red.
  - B: entry candidates oldest first. Red.
  - C: session candidates oldest first. Red.
  - D: dashes counted toward the minimum. Red.
  - E: a leading `worker-` counted toward the minimum. Red.
  - F: any character allowed in a prefix. Red (8 tests).
  - G: the candidate cap raised from 10 to 20. Red.
  - H: the `fork` kind label replaced by `main`. **Survived** (note 1).
  - I: the exact-id session read skipped. Red.
- **Executing the built thing: ran, in process.** Every scenario and test calls the real server through an MCP
  client and checks the store with plain SQL. I did not run the CLI from `dist/`.
- **Tests I ran, one at a time:**
  - `tests/server/export-prefix.test.ts`: 31 of 31 passed.
  - `tests/journal/shards/journal-recall.test.ts`: 31 of 31 passed.
  - `tests/session-ends.test.ts`: 74 of 74 passed.
  - The continuity shard, filtered to the new scenario only: 1 passed.
  - The workers shard, filtered to the new scenario only: 1 passed.
  - `tests/feature-guards.test.ts`: 20 of 20 passed.
  - `npm run typecheck`: held at 0 errors.
  - `npm run release-scan`: clean.
  - `docketry lint`: 137 findings, the same as the builder's figure. D1750 shows up only in the list of
    "visionary-tagged relations".
- **Not run:**
  - `npm run lint`
  - the whole continuity shard (the builder's run of it also did not finish)
  - the full suite

## 3. Matches the brief and the ruling

- **W1: holds.** The id is resolved before `exportJson` (server.ts:2156-2163). Reliance, `referencedBy`, the fence
  and the ceiling message all use `wholeId`.
- **W2: holds.** The lookup uses GLOB inside the caller's tree. `+tree_id` keeps SQLite on the primary key's
  index, and the plan test holds that. The speed question is answered in the hand-over.
- **W3, W4, W5: hold.**
- **Exact id first: holds.** For entries, an exact lookup inside the tree comes first. For sessions, the prefix runs
  only when a read by the whole id found nothing. `workerClientReadOf` matches on `instr` of the quoted JSON id, so
  it matches whole ids only and does not guess.
- **Reply keys:** only added. **Migration:** none.
- **Docket:** D1750 `[V]` amends D1712. It touches D1712, D1719, D2, D186 and D1617, and its comment cites the
  ruling in the required form.
- **Anything private in a committed file:** nothing found.
- **Changes outside the brief:** the `CODEX_CLAIMS_TODAY` guard count goes from 15 to 16. The hand-over explains
  why; the new scenario repeats D410's recorded When.
- **Owner's choices taken by the builder:** none. The changed delete sentence and the age-only candidates are both
  marked and sent to the owner.

## 4. Findings (all notes, none blocking)

1. **The `fork` kind label has no test.** At `src/id-prefix.ts:73`, replacing
   `forkLinkOf(...) !== null ? 'fork' : 'main'` with `'main'` keeps all 31 tests green (probe H). Fix: in
   export-prefix.test.ts, register a fork link for one self session and assert that its candidate's kind is `fork`.
   Then add a mutant row.
2. **One ruled scenario sentence was changed.** At `features/journal-recall.feature:272`, the ruled sentence "Then the
   entry is still there and the reply says the id was not found" now ends at "still there". The code answers
   `deleted: true` for any id it does not hold. The builder chose the narrowest option and sent it to the owner (For the
   owner, item 1). I agree. The coordinator should put this in front of the owner rather than leave it buried.
3. **Count: the delete scenario is vacuous.** It was green before this change, since delete never took a prefix, so
   no revert of this unit can turn it red. The hand-over counts it as "vacuous 0". It should count 1, kept as a
   regression guard.
4. **The worker scenario sits in a different feature file, with different Given words.** It is in
   `features/journal-workers.feature:202`, not in continuity, and it reuses D410's recorded Given and When instead of
   the ruled words ("started through the ticket door ... as recorded"). The behaviour is the same, and so is the
   provenance (recorded). The builder flagged it. Accept it, or move it if the owner wants the words exactly as ruled.
5. **"Wrong claim 3" in the hand-over is not wrong.** The notes say 13 characters separate the three Codex sessions,
   and that is true; they never said 13 is the minimum. Ten characters, counting the dash, are the minimum, and that
   finding is useful. Reword it as a refinement.
6. **Nit: the commit trailer differs.** COMMON.md asks for `Co-Authored-By: Claude <noreply@anthropic.com>`. The
   commits carry `Claude Sonnet 5.5`. Not worth rewriting history.
7. **Nit: the merge `node_id` door has no test.** The code leaves merge alone, so this does no harm today.

## 5. Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 1 (the delete guard, note 3) / narrowed 0 / unlit 0 / absent 0 / mirror 0.
"Half-lit" was considered for "with when each started": the binding checks only that each candidate's age has the
right shape. That is consistent with W5's "age", so I did not count it.
