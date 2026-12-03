# Hand-over: u7-prefix-ids (beta.6 batch 2), builder

Branch `b6/u7-prefix-ids`, from `beta.6/scoping`. Docket D1750 `[V]` (amends D1712 item 1).

## What was built

- `src/id-prefix.ts` (new): the rule and the lookups. `isPrefixCandidate` (characters `[0-9A-Za-z-]`, at least 8 not
  counting `-` or a leading `worker-`), `resolveNodePrefix` (exact id first, then `GLOB '<prefix>*'` inside the tree),
  `resolveSessionPrefix` (self rows with `agent_id ''` and worker client sessions through `json_each`, one list,
  newest first), `ambiguousReply`. `NODE_PREFIX_SQL` holds `+tree_id` (see "EXPLAIN").
- `src/flat-store.ts`: `resolveNodeId`, `resolveSessionId` (thin, beside `sessionRead`).
- `src/server/server.ts` (export handler): `node_id` resolves BEFORE `exportJson`, so reliance, `referencedBy`, the
  fence and `whose` see the whole id; one match adds `resolved_from`; several give `{found:false, ambiguous:true,
  given, candidates<=10, more, message}` with nothing read; none is today's path. `session` resolves only where the
  whole id read none. The two input descriptions say the prefix is taken. Delete, merge, `supersedes`, `refs`: untouched.
- Charter: `features/DOCKET.md` D1750; three scenarios in `journal-recall.feature`, one in
  `journal-workflow-continuity.feature`, one in `journal-workers.feature` (see "Questioned"). Steps:
  `journal-recall.steps.ts`, new `journal-workflow-continuity-u7-prefix.steps.ts`, `journal-workers.steps.ts`.
- `tests/server/export-prefix.test.ts` (new, 31 tests), `tests/mutants/u7-prefix-ids.json` (8 rows),
  `tests/feature-guards.test.ts` (Codex claim count 15 to 16: the workers scenario repeats the D410 step).

## EXPLAIN (W2's speed question)

The note's claim "SQLite can use the primary key for a literal-prefix GLOB" is true only when the planner prefers it.
With `WHERE tree_id = ? AND node_id GLOB ?` and no ANALYZE (none ever runs on a store) the planner chose
`idx_nodes_tree_leaf (tree_id=?)` and scanned the tree: 27 ms per lookup at 100000 rows in a 300000-row table.
With `+tree_id = ?` it chooses `SEARCH nodes USING INDEX sqlite_autoindex_nodes_1 (node_id>? AND node_id<?)`: 0.1 ms.
Held by a plan test (both forms). The exact-id lookup is the primary key (0.02 ms), so a fetch by whole id pays one extra cheap probe.

## Tried and rejected

- Plain `tree_id = ?` (slow, above). `INDEXED BY sqlite_autoindex_nodes_1` (names an auto index; brittle).
- Resolving inside `exportJson`: the notes' W1 says before it; done in the server so the store's export API is unchanged.
- Putting the worker-client scenario in the continuity feature: its world cannot start a ticketed worker (see below).

## Surprises

- A delete of an id that is not there answers `{deleted:true}` today. The brief's scenario says "the reply says the id
  was not found": false for the code. The scenario asserts only that the entry is still there, and says so.
- Codex ids: "01a1c284-1866", "-b224", "-e515": the minimal separation is 10 characters with the dash (9 without);
  13 characters is enough, as ruled. The notes' "13 separate them" is a safe figure, not the minimum.
- `scripts/mutation-check.mjs` keeps its state in `node_modules/.cache`, which here is the main checkout's (symlink).

## Likely questioned

- `+tree_id` (above). Candidate `kind` for a session is `main` or `fork` (`fork` by `forkLinkOf`) or `worker`; the
  `fork` branch has no test of its own. A session candidate shows age, not a start time ("when each started" in the
  brief's scenario is carried by the age).
- The worker scenario sits in `journal-workers.feature`, beside D410, reusing its Given and When; the brief put both
  session scenarios in continuity. The guard's Codex count rose by one for the repeated When.
- The ambiguous reply is for both `node_id` and `session`; for a session it does not mention reliance.
- The ambiguity test renames a row's id by raw SQL as setup (ids are random).
- Reliance by prefix: the one-match path counts exactly as the whole-id read (asserted 1 then 2).

## Wrong or imprecise claims of the notes

1. "The reply says the id was not found" on delete (above).
2. "SQLite can use the primary key" without `+tree_id` (above).
3. "13 characters separate them": 10 with the dash suffice.

## Tests run (one at a time)

- `npm run typecheck` held at 0; `npm run lint` clean; `npm run release-scan` clean.
- `tests/server/export-prefix.test.ts` 31 of 31; `tests/journal/shards/journal-recall.test.ts` 31 of 31;
  `tests/session-ends.test.ts` 74 of 74; `tests/feature-guards.test.ts` 20 of 20 (after raising the Codex count);
  `instructions-drift`, `flat-store-server`, `reply-ceiling` 29 of 29.
- Continuity and workers shards: only the new scenarios by name (pass). The whole continuity shard did not finish in
  590 s on the loaded machine (killed by the timeout, no verdict): NOT run whole.
- `docketry lint features/DOCKET.md --corpus features`: 137 findings before, 137 after (D1750 adds none; digits are spelled in words because braced numbers demand spread lines).
- Revert checks: the eight mutant rows in `tests/mutants/u7-prefix-ids.json` (each one reverts or breaks a part of the
  fix): 8 RED, 0 survivors. They cover minimum length, `>1` (node and session), exact-first, resolve-before-export,
  `resolved_from`, `+tree_id`, the worker search. Not mutated: the `fork` kind label; the exported-`NODE_PREFIX_SQL` count query.

## For the owner

1. A delete of a missing id says `deleted: true`. Recommendation: make it say not found (a separate, small change;
   not built, not in the brief).
2. Candidate lists show age only. Recommendation: keep.

## Not done

Nothing in the brief. Not changed: delete, merge, supersedes, refs. No migration. No full suite.

## Counts for the new bindings

hollow 0 / half-lit 0 / vacuous 0 (the delete scenario is a guard of a refusal that is the default: it goes red only if delete starts taking prefixes; no revert check applies) / narrowed 0 / unlit 0 / absent 0 / mirror 0.
