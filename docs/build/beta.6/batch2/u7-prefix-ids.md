# Unit u7-prefix-ids: fetch an entry or a session by the first characters of its id (D1712 item 1; ruled 2026-12-02)

Branch `b6/u7-prefix-ids`. Docket range D1750 to D1753. Base: given in your prompt (after u6 merges).

The owner ruled 2026-12-02, by structured question, for the recommendation of recs-smalls (the coordinator's
notes): Part 1 item 1, and Part 2 sections C1, B (W1 to W5), D (the three recall scenarios and the two session
scenarios), E ("Prefix ids") and F (unit S6: the test files and mutants it lists). Read those sections; they are the
spec. In short:

- Only `treecontext_export` takes a prefix, for `node_id` and for `session`. Resolution happens in the server
  BEFORE `exportJson`, so reliance, `referencedBy`, the fence and the `whose` label see the resolved id (W1).
- Match: `node_id GLOB '<prefix>*'` inside the caller's tree, only for prefixes of `[0-9A-Za-z-]`; any other
  character takes the whole-id path only (W2). Minimum 8 characters, not counting `-` or a leading `worker-` (W3).
- Sessions: search both `session_registry.session_id` (agent_id '') and worker client sessions
  (`json_each(client_sessions)`), joined into one list (W4).
- One match: run today's path with the whole id, add `resolved_from: "<prefix>"`. Several: `{found:false,
  ambiguous:true, given, candidates:[<=10, newest first: whole id, kind or session state, age], more:N, message}`,
  nothing read and nothing counted as relied on. None: today's words. Reply keys only added. No migration.
- Delete, merge `node_id`, `supersedes`, `refs` never take a prefix.
- Exact match always wins over prefix.

Docket: one new row `[V]` amending D1712 (item 1), citing the ruling of 2026-12-02 and recs-smalls; touches D1719,
D2, D186, D1617. Settle W2's speed question with `EXPLAIN QUERY PLAN` and say the answer in the hand-over.
End to end: fetch by prefix an entry another refers to, and compare `referencedBy` and the reliance count (plain
SQL) with a whole-id fetch. Codex fixtures: three recorded sessions share `01a1c284`; 13 characters separate them
(verify in `tests/fixtures`).

Tests: `tests/journal/shards/journal-recall.test.ts`, the continuity scenarios you add (by name),
`tests/session-ends.test.ts`, a new `tests/server/export-prefix.test.ts`, `tests/feature-guards.test.ts`. Mutants:
minimum length, `>1`, exact-first, resolve-before-export.

Hand-over: `docs/build/beta.6/u7-prefix-ids.md`.
