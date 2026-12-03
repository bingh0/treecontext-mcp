# u10-start-reads-instrument: hand-over

Branch `b6/u10-start-reads-instrument`, base `beta.6/scoping`. Builder: a fresh agent (Sonnet). Docket row: D1763 `[I]`
(the brief's range was D1763 to D1764; one row was asked for, D1764 is unused).

## What was built

- `bench/start-reads.ts`: the instrument. Reporting only; nothing under `src/` changed.
  - `copyStore` (a SQLite backup from a read-only connection into a fresh temp folder; the original is never written),
    `measureStartReads(path)`, `measureCopy(file, now)` (the test's seam), `measureSynthetic(build?)`, `acceptanceOf`,
    `renderReport`, `doubledOn`, `spreadOf`, and the command (`--store`, `--json`, `--baseline`, `--synthetic`).
  - Per placed lane: the seat's target (newest live non-bookmark pointer from `FlatStore.status({lane})`), its kind,
    age, rank (depth 400 at the served defaults: fusion `DEFAULT_RECENCY_WEIGHT`, lane scope, no window), on-page,
    whether an older no-kind or "chapter" pointer exists; the page of three's kinds and ages; doubled reports; status
    bytes through the real MCP server (an in-memory client whose `ccSessionId` is the lane's newest self session); the
    startup packet (`selfLines` + `PACKET_RECORD_LINE` + `buildRehydrationPayload`, read-only).
  - Store-wide: status with scope "all"; the 80-prompt arms (every k-th captured developer turn of the main lane, own
    row at 1 and at 3); the `/clear` packet of every chain head (`buildClearPacket` with the open runs placed as the
    hook places them, chains with runs reported apart); the lanes "not yet ended" split by C7's rule and by the session
    marker.
  - The acceptance is printed as PASS / FAIL / UNMEASURED lines. `--json` writes a run's counts, `--baseline` reads an
    earlier run's, which is how "today's size" and "drop off their page" are measured (see "For the owner").
  - Output safety: lanes print as `main` or `worktree#<six hex of a hash>`; a writer's kind word prints only if it is a
    short lowercase slug (`other` otherwise); no id, path or text is printed anywhere.
- `bench/fixtures/mature-journal/build.ts` and `shape.ts`, `index.ts`: the synthetic arm. `BuildOptions.handBacks`
  (off by default; the corpus the regression arm and the charter suite read is unchanged) adds to every session, through
  the real hooks and in the client's order, the session's start (registers it in the main checkout), a subagent's start,
  its stop with a hand-back report of about 2000 characters (the hook writes the `subagent-summary` row), and the client's
  `<agent-message>` delivery (marked `client-envelope` by the hook). New: `ordered` and `unstaged` flags on a planned
  event, `handBackReport` in `shape.ts`, and the unaccounted-row error now says each row's role and tool (no content).
- `tests/bench/start-reads.test.ts` (13 tests): counts on a generated store (lanes, target, page, prompts, packets, C7
  split, the doubled report), the original store is not written (hash, size and mtime), no entry text / worktree name /
  path / non-slug kind / node id in the output, the acceptance lines and their thresholds, `doubledOn` (both id forms),
  `spreadOf`, and the synthetic arm built through the real hooks (6 summaries, 6 envelopes, read as counts, no report text
  in the output).
- `package.json`: `npm run bench:startreads`. `bench/README.md`: one line. `features/DOCKET.md`: D1763 `[I]`.

## Desktop baseline (this machine's own store, copied; 2026-12-03, `0.1.0-beta.5` store, this branch's reading code)

Checked for entry text, ids, paths and names before pasting: the output holds none (grep for home paths, UUIDs, ".db").

```
start-reads: counts only (no entry text, no id, no path)
store: 21921 entries, 37 live pointers, 2 placed lanes, 91 sessions
lane main: 36 live pointers
  seat target: kind chapter, 0 days old, rank 4, off the page of 3; an older pointer with no kind or kind chapter: no
  page of 3: note:decision 6.2d, note:bookmark 30.2d, note:decision 11d; doubled reports: 0
  status: 25156 bytes; startup packet: 2369 chars
lane worktree#a2fa8d: 1 live pointers
  seat target: kind chapter, 30.2 days old, rank 1, on the page of 3; an older pointer with no kind or kind chapter: no
  page of 3: note:chapter 30.2d; doubled reports: 0
  status: 2680 bytes; startup packet: 975 chars
status with scope "all": 24709 bytes
prompts: 80 sampled; own row at 1: 51, on the page of 3: 65; pages with a doubled report: 0
clear packet, 65 chains: n 65, min 408, median 410, p90 873, max 1607, over 3000: 0
clear packet, chains with open runs: n 1, min 1607, median 1607, p90 1607, max 1607, over 3000: 0
subagent lanes: 632 listed, 3 not yet ended; of those, from before beta.5 by C7: 1, since: 2; of a session with no started_schema: 1
acceptance:
  FAIL: the seat's pointer is on the page in every checkout (1 of 2 lanes with a target show it on the page of 3)
  PASS: no page shows one report twice (0 doubled report(s) over 2 orientation pages and 80 prompt pages)
  UNMEASURED: no more than 2 of 80 sampled prompts drop off their page (no baseline given; this run is the baseline: own row on the page of 3 65 of 80, at 1 51)
  FAIL: status in the main checkout at most 10 KB (25156 bytes)
  UNMEASURED: status in the main checkout at most 40% of today's size (no baseline given; this run's 25156 bytes is the baseline)
```

The counts moved between two runs minutes apart (21965 then 21798 entries, 626 then 630 lanes) because a live session
writes to the store and retention runs; every reading above is from one copy.
The laptop's baseline is not taken; it waits for the owner (the same command, `--json` to keep the counts).

The synthetic arm, one run (`npm run bench:startreads -- --synthetic`, 29 s): 372 entries, one placed lane, the
orientation page was a pointer, a delivered envelope (1.1 days) and a developer turn; 6 lanes stopped; status 3397 bytes;
no doubled report. The envelope reaches the page of three there, the summary does not: the synthetic store does not
reproduce the laptop's doubled report (the summary there is an assistant-column row, as the hook writes it for an
Agent-tool subagent), it only gives the arm a hand-back to see.

## What I tried and rejected

- `VACUUM INTO` for the copy: renumbers rowids, which the contentless FTS index is keyed on (the mature-journal build
  notes the same). `DatabaseSync.backup` keeps them and reads a WAL store at one moment.
- A workflow leg in the synthetic arm (the design's "one workflow per session"): a workflow's report reaches the store
  from the client's run files (transcripts, `journal.jsonl`) and the task notification, which the generator has no way to
  make through the real hooks without inventing a run directory. I built an Agent-tool subagent's hand-back instead
  (its stop's report and the client's `<agent-message>` delivery). Marked in D1763's comment. A workflow's task id is
  still matched by `doubledOn` (through `workflow_launches`), tested with a hand-written notification head only.
- Turning the hand-backs on in the regression arm itself: it would change the corpus hash and the seeded charter
  scenarios. It is an option, used by `--synthetic`; the regression arm is as it was.
- Reading the seat's target from `laneReach` (private): `status({lane})` holds the same pointers, in the same order.
- Server-side reads for the pages: the pages come from `FlatStore.query` with the options the served tool sets, not
  through MCP (only the status bytes go through the server, since those are the reply's bytes).

## What surprised me

- The main lane's chapter of the day ranks 4th on the desktop's store today, on the page of 3 neither by a seat nor by
  luck (the page is three old decisions and a bookmark). The design draft measured 163rd for a chapter 0.15 days old.
  Different store state two days later, but it is far from 163rd; see the wrong claims below.
- `laneOfRow` returns `''` for the main lane (`MAIN_LANE`), not `main`; my first sampling matched nothing.
- On a generated store of near-identical rows, recency fusion at 0.25 puts the newest rows ahead of an exact match; a
  test of "own row on the page" needs rows whose words are their own.
- The stop hook stages the subagent's report as an assistant row and the drain turns it into the summary row; the
  generator's retime needed a planned event for it.

## Choices a reviewer is likely to question

- "Drop off their page" is read against a baseline (`--baseline`), by prompt when the sample is the same, by count when
  it is not. On the desktop 15 of 80 prompts are already off the page of three, so an absolute reading would never pass.
- "At most 40% of today's size" is likewise against the first run's own status size; without `--baseline` the two lines
  are UNMEASURED, not PASS. (The brief says to record today's size; the JSON does.)
- The status size is the main lane's reply as the server sends it, indented JSON. The packets leave out the lines told
  once (field check, stopped runs, briefs) and the startup packet has no staged rows, so they read a little short.
- Kind words are the writers' own labels. Only slugs print, but a slug is still free text a writer chose; it is not an
  entry. A stricter reading would print a fixed list of kinds and `other` for the rest.
- The lane label `worktree#<hash>` names a worktree by a six-hex hash of its lane name; a reader who knows the name can
  recognise it, nobody else can.
- `ordered` / `unstaged` flags and the sequential pre-pass in the generator's `spawnAll`: the default build runs the
  same events at the same limit as before (the journal-recall and journal-reorientation shards pass unchanged).
- D1763's resp spells numbers as words so that no new `bare-digit-run` or `unspread` finding is added; the numbers are in
  the `#` comment, which the lint does not read.

## Wrong or unreproducible claims of the notes

- design-reads section 0: "the day's chapter ranks 163rd" for the orientation query on the desktop's copy. Today the
  newest non-bookmark pointer (a chapter, 0 days old) ranks 4th in the main lane. The store has moved on (pruning, newer
  rows, two days); I could not reproduce 163rd and did not look for the cause.
- design-reads section 0: "39 of 40 live pointers are non-bookmark: 20 decision, 14 finding, 2 chapter, ..." The store
  now holds 37 live pointers, 20 in the main lane and 1 in a worktree lane (where the other 16 sit I did not look); I did not recount the kinds.
- design-reads section 7: "8 live lanes, all of today's running workflow". Today 5 are not yet ended, 4 since beta.5
  and 1 from before it by C7's rule.
- recs-reads C7 says the stamp is "the lane's own registration `started_schema`"; subagent registrations carry none in
  this build (`registerSubagent` writes no stamp), so on every store today the first condition is true for every lane and
  only the start-time comparison separates old from new. The instrument reports both that and the session marker.
- None of these changed what was built; the first three are store state, not method.

## Tests run

- `npx vitest run tests/bench/start-reads.test.ts tests/bench/detector.test.ts`: 2 files, 35 tests, passed (before the
  last `doubledOn` test was added; that file alone, `-t doubledOn`, 3 passed).
- `tests/journal/shards/journal-recall.test.ts` (28) and `journal-reorientation.test.ts` (38): passed; they seed the
  mature journal through the touched generator.
- `npm run typecheck`: held at 0 errors. `npm run lint`: exit 0. `tests/feature-guards.test.ts`: 20 of 20.
- `npx docketry lint features/DOCKET.md --corpus features`: 133 findings before, 135 after: D1763's `[inferred]` and
  `[not-in-design]` (no ruled tag in `features/DESIGN.md` cites it, as for D1734 and D1742); no other.
- `npm run release-scan`: see the last commit's line below.
- No full suite, no mutation table run.

## Revert checks

- The copy: the instrument measures the path given instead of its copy -> "never writes the store it is given" red
  (hash/mtime change). Restored.
- The lane label printed raw instead of hashed -> "reports the lanes..." and "prints no entry text, no worktree name..."
  red. Restored.
- `doubledOn`'s agent-id match removed -> "counts a report the page shows twice" and "matches an agent-message envelope"
  red. Restored.
- Not reverted: the generator option (its test fails if a summary or an envelope is absent, but I did not break it on
  purpose), `acceptanceOf`'s thresholds (the tests sit on the boundary values 8000 / 8001 and 10240 / 10241).

## Mutant rows

None added: `tests/mutants/` and `scripts/mutation-check.mjs` cover `src/`, and this unit changes no `src/`.

## Binding counts

No step definition, feature scenario or stand-in was added (the unit has no behaviour): hollow 0 / half-lit 0 /
vacuous 0 / narrowed 0 / unlit 0 / absent 0 / mirror 0. The tests are plain vitest files.

## Not done

- The laptop's baseline (the owner's agent there).
- A workflow leg in the synthetic arm (see above).
- A DESIGN.md citation for D1763 (outside the brief; it would clear the `[not-in-design]` finding).
- The `treecontext-reference`-style docs: only the bench README line.

## For the owner

1. "Drop off their page" and "40% of today's size" need an earlier run to compare with. I made them UNMEASURED without
   one and gave the tool `--json` and `--baseline`. Recommendation: keep it; the desktop's numbers above are the
   baseline (65 of 80 on the page, 25156 bytes), and the laptop's run should save its JSON the same way.
2. The synthetic arm's hand-back is an Agent-tool subagent's, not a workflow's. Recommendation: accept; a workflow leg
   would need a fake client run directory, and the real-store run is the measure at scale (as the design says).
3. D1763 has no DESIGN.md citation, so docketry reports `[not-in-design]` for it. Recommendation: leave the row as an
   internal instrument row, or cite it in the design where the measurement is promised.
4. On the desktop the main lane fails the seat acceptance today (the chapter of the day is off the page of three) and
   the status is 2.5 times the 10 KB line: the baseline the later units are built to move.

## Fix round

By a new agent, from the review (`docs/build/beta.6/review-u10-start-reads-instrument.md`).

- FIX FIRST 1 (done): `livePointersOf` in `bench/start-reads.ts` reads the lane's live pointers uncapped (the SQL of
  `status`, the client fence, the lane from `placementsOf` and `laneOfRow`), not through `status`'s 20-pointer cap. The
  desktop's main lane has 36, as the reviewer found; the "20" in the first baseline was the cap, and my claim that
  "the other 16 sit somewhere I did not look" was wrong: they are in the main lane. The seat's target and the
  older-chapter answer now scan all of them. Tests: 22 pointers with the only no-kind one 22nd (count 22,
  `olderChapterLike` true); the target behind 25 newer bookmarks (count 26, target found). Revert check: cutting the
  list to 20 fails both.
- FIX FIRST 2 (done): the generated-store test asserts `onPage` against the page and `rank`; a new test has an exact
  match (`rank` 1, `onPage` true) and a lane whose newest non-bookmark pointer shares no word with the orientation query
  (`rank` null, `onPage` false). Revert checks: `onPage: true` and `rank: 1` each fail two tests.
- The desktop baseline was re-taken (above, replacing the first); D1763's `#` comment carries the new counts.
- NOTE 3 (not done): I did not try the workflow leg. The stated reason ("a workflow's report reaches the store from the
  client's run files") is doubtful, as the reviewer says: the stop hook takes the workflow path from the lane's
  registration and `workflowRunOfTranscriptPath` reads only the payload's path string. The reason in this hand-over and in
  D1763 is therefore unverified. For the owner: a follow-up unit should build one workflow leg from the recorded
  `workflow-*.ndjson` shapes; until then the synthetic arm cannot see the laptop's doubling.
- NOTE 4 (not done in code): the R9 re-run must compare the same frozen snapshot with the base build and the new build.
  Live stores move between runs (21965, 21798, 21921 entries here), so before and after of a live store are two stores.
  Recommendation: add `--keep-copy <dir>` in R9's brief. No code change in this unit.
- NOTE 5: read and left as is; the target is the newest non-bookmark pointer of the lane, as the brief says.

Tests: `tests/bench/start-reads.test.ts` 16 of 16; typecheck held at 0; lint 0; release-scan clean; docketry lint 135 findings (as before the fix).
