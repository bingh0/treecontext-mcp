# Unit u17-old-lanes: a subagent lane from before beta.5 with no end on record is said to be so (ruled 2026-12-02)

Branch `b6/u17-old-lanes`. Docket range D1780 to D1783. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch5/COMMON.md`, and through it `docs/build/beta.6/batch2/COMMON.md`.

## What is wrong today

The list of lanes with no summary, asked with no filter, returns subagent lanes registered before 0.1.0-beta.5
as "not yet ended", some with no rows (D1717's smoke test, on a store of about twenty thousand entries). The
upgrade does not look back at those lanes (D1460), and nothing will ever record their end. The count line every
search carries (D556) counts them as running.

## What the owner ruled (recs-reads, Part 1 item 9, accepted in the group 6 to 12)

Subagent lanes from before beta.5 that never recorded an end are shown as "no end recorded (from before
0.1.0-beta.5)" and counted apart, not as "not yet ended". Nothing is hidden, and nothing is written to old
stores. A subagent that is running now is never given this label.

Build it as the note's Part 2 says: section C7 (the rule: the lane's own registration carries no
`started_schema`, and its `started_at` is earlier than the store's first session self row that carries one, or
the store holds no such row; the session's own stamp is never read), finding F5, B (the line on
`started_schema`: from beta.6 a subagent's registration writes it, and the doctor's self-row query keeps
`agent_id = ''`), D (the two `@D556` scenarios), E (the "Old lanes" row: it amends D536's set of readings and
D556's count line, touches D1460 and D648), G (check whether a Codex CLI or an Antigravity CLI session start
writes `started_schema`, and say what you found).

The reading is made at read time from evidence, as every ending is (`subagentOutcomeOf`,
`src/subagent-endings.ts`): no row of an old store is written. It is a value of the `outcome` filter of the
lanes list (`list_lanes_with_no_summary`), counted apart in D556's line, and it appears wherever a lane's outcome
is read today (the lanes list, a run's read, a run export's head, the search's count line): find every reader
of the outcome and say in the hand-over which you changed and which need no change. The residual the note
names (a beta.4 session resumed under beta.5 before any new session started has its beta.5 subagents read as
old) is accepted: say it in the docket row's comment.

`bench/start-reads.ts` already reports this split ("from before beta.5 by C7"). The rule you build and the
instrument's must be one rule: if the instrument computes it on its own, make it call yours.

## Not yours

- `laneReach` and `seatOwnChapter` in `src/flat-store.ts` and the search's ranking (unit u16, working now).
- `landsAsSideCall` and the drain's write of a compaction summary (unit u18, working now).
- The status reply, and the instructions card (`src/server/instructions.ts`): it has no room, do not change it.
- Any write to a registration of before this build, and any migration.

## Proof

- The two scenarios, with stores made the way an earlier build made them: a registration with no
  `started_schema` is written by the stand-in that stands for the earlier build, never by raw SQL in a step
  (`tests/journal/standins.ts`; read its header and the stand-in guard of `tests/feature-guards.test.ts`). If an
  earlier build's store fixture exists under `tests/fixtures/`, prefer it.
- A running subagent of today is never read as old: of a new session, and of a session registered before beta.5
  and resumed now (the second scenario).
- A store with no stamped session at all (every registration from before migration 045).
- Mutant rows, each red against its target: the start-time comparison turned round; the session's stamp read in
  place of the lane's; a subagent's registration no longer writing `started_schema`; the new reading counted
  among "not yet ended" in the count line.
- Test files: `tests/subagent-endings.test.ts`, `tests/subagent-endings-census.test.ts`,
  `tests/search-aside.test.ts`, `tests/session-ends.test.ts`, `tests/bench/start-reads.test.ts`, the shard
  `tests/journal/shards/journal-workflow-reading.test.ts`, `tests/feature-guards.test.ts`; and every test file
  that names a function, constant or reply string you change (search `tests/` for each, the words "not yet
  ended" among them).
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u17-old-lanes.md`.
