# Unit u16-seat: the orientation page's last place goes to the newest live plan (ruled 2026-12-02)

Branch `b6/u16-seat`. Docket range D1776 to D1779. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch5/COMMON.md`, and through it `docs/build/beta.6/batch2/COMMON.md`.

## What is wrong today

A session's own agent searches "what was I working on, what was the next step" at every start. The page of three
keeps its last place for the lane's own live chapter the search matched (D374, `seatOwnChapter` in
`src/flat-store.ts`). Two faults were measured (D1763, `bench/start-reads.ts`, and D1717's smoke test):

- any live decision or finding already on the page counts as "a chapter is on the page", so the seat does not
  fire and the day's chapter never shows (on one store it ranked 163rd; at the baseline of 2026-12-03 it was at
  rank 4, off the page of three, behind a decision, a bookmark and a decision);
- where the seat fires it takes the best-ranked own pointer, not the newest, so an old pointer that shares more
  words with the search wins over the plan the developer last wrote down.

## What the owner ruled (recs-reads, Part 1 item 1)

The last place of the page goes to the newest live resume pointer that is not a bookmark: the session's own first
(the one the packet after a `/clear` shows, read over the session's clear chain, D216), else the checkout's,
whenever it shares a word with the search and is not already on the page. Never the first place. He gave up:
when the newest pointer is a decision or a constraint, that takes the seat, not the older chapter; about 2 in 80
ordinary lookups lose their third hit.

Build it as the note's Part 2 says: section C1 (the design), A (findings F3, F4, F14), B (the first three
lines), D (the two `@D374` scenarios, which go into the feature file that holds D374's), E (the "Seat" row: it
amends D374 and touches D216, D275, D376, D379, D1717), G (the lookup cost is re-measured by your own test).

What stays as it is: the seat's other conditions (`top_k` of 2 or more, relevance order, no
`chapterPlacement: false`, filtered candidates only), D275's lift, what a subagent, a worker of the ticket door
and an unplaced caller get, and which entries count as a chapter anywhere else (`checkpointKindOf`, the handoff's
default form, the packet's handoff line, `newestCheckpoint`, the pre-stamp door of D378: finding F14).

The question section G leaves for the owner ("on the laptop the newest pointer may be a constraint: ask before
R1") is settled and is not yours to ask: both baselines show a chapter as each lane's newest pointer that is not
a bookmark, and his ruling already says a decision or a constraint takes the seat when it is the newest.

## Not yours

- The label of a pointer in status and in the packet (the next unit), the status reply's shape, the rename of
  `other_lanes`, scope "all". Do not change the status handler of `src/server/server.ts`.
- The readings of a subagent's ending and the count line of lanes with no summary (unit u17, working now in
  `src/subagent-endings.ts`, `registerSubagent` and the lanes list).
- `landsAsSideCall` and the drain's write of a compaction summary (unit u18, working now).
- The instrument's run on a real store: the coordinator runs it after the merge. Keep `bench/start-reads.ts`
  reading the seat's target as you build it; if the two differ, change the instrument to match and say so.

## Proof

- The scenarios, bound honestly: the first one needs a store where the old rule fails (30 live decisions and
  findings and a long old report that match better than today's chapter). Run it against the base first and see
  it red.
- A test of your own that measures the cost the owner accepted: over a set of ordinary lookups in a lane with a
  live pointer, how many pages lose their third hit to the seat. Say the number in the hand-over; the note says
  about 2 in 80 and computed it outside the code.
- Mutant rows, each red against its target: the newest taken as the best-ranked; the chain not read first; the
  match no longer required; the seat taken at `top_k` 1; the seat put first.
- Test files: `tests/session-registry.test.ts`, `tests/search-aside.test.ts`, `tests/checkpoint-cap.test.ts`,
  `tests/bench/start-reads.test.ts`, the shards `journal-orchestration`, `journal-reorientation` and
  `journal-recall` under `tests/journal/shards/`, `tests/feature-guards.test.ts`; and every test file that names a
  function, constant or reply string you change (search `tests/` for each). The statement count of
  `tests/search-aside.test.ts` ("statement preparations for a session search stay constant") is a real bound: if
  the seat prepares one more statement, say why it must, and change the count deliberately.
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u16-seat.md`.
