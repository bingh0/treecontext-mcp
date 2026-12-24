# Unit u21-leftovers: the mutation table's stale rows and a guard for them, two tests u17 left, and the docket's text

Branch `b6/u21-leftovers`. Docket range D1797 to D1803. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch6/COMMON.md` and the files it names.

No behaviour changes in this unit, except one line the review of u17 asked for (item 2). Three parts.

## 1. The mutation table stops on rows that apply to nothing

`node scripts/mutation-check.mjs` (no argument: the release's full table) stops at the first row that is not
RED. The reviews of batch 5 found 13 rows whose `find` text is no longer in their source file, left behind by
earlier units' edits: `tests/mutants/fx14-return.json` 5, `fx17-config.json` 3, `fx18-reading.json` 2,
`fx19-words.json` 2, `fx3-readers.json` 1. Batch 5's merge may have added more: count them yourself first, over
every file of `tests/mutants/`, and say the number.

- Re-aim each stale row: find where the mutated code went, give the row the `find` and `replace` text that makes
  the SAME mutation there, and run the row by name: RED against its target, after a green control. A row whose
  mutation no longer exists in the code (the behaviour moved or went) is not re-aimed to something else: say
  which, why, and delete it only if no behaviour is left for it to hold; otherwise list it "For the owner".
- Add a guard, as a test: every row of every file of `tests/mutants/` has its `find` text in its source file
  exactly as many times as the runner needs (read the runner for the rule it applies). It reads files only and
  runs in seconds. It goes where the repository's guard tests live, or in a file of its own beside the
  selection's test of the runner. Show it red on one stale row before you fix that row.
- Do not run the full table. Run the rows you re-aim and nothing else; say the time each took.

## 2. Two clauses of D1781 with no test (review of u17, round 2, notes 1 and 2)

`docs/build/beta.6/review-u17-old-lanes-2.md` gives both test cases and their mutant rows: the `agent_id = ''`
condition on the first stamped session (`firstStampedSessionAt` in `src/subagent-endings.ts`) and the moment
check on staged events in `beforeBeta5Of`. Add the two tests and the two rows in `tests/mutants/u17-old-lanes.json`.
Note 2 of that review: the read in `beforeBeta5Of` that looks for work seen since gives no `tree_id`, so SQLite
scans the session index; add the one line the review names so the read uses the index, and show the plan before
and after (`EXPLAIN QUERY PLAN`) in the hand-over. That line is the only change under `src/` this unit makes.

## 3. The docket's text

Rows and fence sentences that record what is already decided or found. No scenario, no code. Each row follows
the grammar of recent rows and says in its `#` comment where it comes from. Check each against the docket as it
stands today before you write it: some of what the notes asked for on 2026-12-01 is done or overtaken, and a row
that repeats a later one is not written.

- **recs-smalls Part 2, C5, E and unit S1** (the fence and docket text batch): D595's reopening condition is met
  and nothing beyond D650 is promised; the dated correction of D1464's comment and the fence's reason for the
  server's notice at exit (C3 of that note); D598: the tester's answers are in, it is taken up as a defect, and
  its design is made in beta.6. Leave out what unit u11 already closed (D1583, D1765).
- **recs-smalls Part 1 item 3 and unit S11**, ruled 2026-12-02: one row records the owner's beta.6 direction on
  Codex CLI and Antigravity CLI (polish that driven recordings find on the core path is reopened; workflows and
  legs from a Codex or agy main, and a bookmark ask from Codex's stop hook, stay deferred until he decides
  whether Codex becomes a second supported main client). Read D1733 first: say what this row adds to it, and if
  it adds nothing, write no row and say so.
- **What the recordings of 2026-12-24 settled** (`recordings-clients.md` in the notes folder; cite facts, quote
  no payload): rows T7 and T8 of recs-turns Part 2 section E, as answers. Antigravity CLI 1.6.4 refuses a call
  of `call_mcp_tool` that carries a field beside its three, before any hook or server sees it, so no import echo
  can carry one and nothing is built (closes D1712's item, ratified open by D1719). The import's strict
  arguments were checked against real sessions of Codex CLI 0.180.0 and Antigravity CLI 1.6.4: each sent only
  declared arguments, and nothing is loosened (closes D1714's item). Both `[I]`: the owner has not read them.
- **The owner's ruling of 2026-12-24, in chat**, `[V]`: the worker skills of D1734 and the worker-commands file
  of D1742 are not released with 0.1.0-beta.6; they are scoped formally first, the developer's own skills and
  the probe of 2026-12-01 being evidence for that scope and not its design; the scope runs beside beta.6 and
  neither waits for the other. The row amends D1734's "open for `0.1.0-beta.6`".
- `features/OUT-OF-SCOPE.md` follows where a row changes what the fence says.

## Not yours

- The label of a resume pointer, the instructions card, install's AGENTS.md block (unit u19, working now).
- `src/persistence/echo-index.ts`, `echo-reindex.ts`, migration 055, the tests of agy's echoes (unit u20,
  working now). A stale row in a file u19 or u20 is changing right now is theirs if their change made it stale.
- `tests/fixtures/claude-code-hooks/events.json` and the two events the client's reference now lists: a later
  unit, after the owner rules on one of them.

## Proof

- Part 1: the count before and after, each re-aimed row RED by name, the guard red then green.
- Part 2: the two tests with their rows RED; `tests/old-lanes.test.ts`, `tests/subagent-endings.test.ts`,
  `tests/search-aside.test.ts` (it counts the statements a search prepares: the added line must not change the
  count, or say why it does).
- Part 3: the docket lint, with no new finding beyond the `[I]` marks of your rows; `tests/feature-guards.test.ts`.
- Typecheck, lint, release-scan.

Hand-over: `docs/build/beta.6/u21-leftovers.md`.
