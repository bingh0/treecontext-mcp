# Unit u10-start-reads-instrument: the measurement tool for what a session start reads (ruled 2026-12-02)

Branch `b6/u10-start-reads-instrument`. Docket range D1763 to D1764. Base: `beta.6/scoping`.

The owner ruled 2026-12-02, by structured question, for the recommendation of recs-reads (the coordinator's notes):
Part 1 item 5 ("Measure before building, on both machines"), and Part 2 sections C4, C1 (the seat's target, which the
tool reports), C7 (the old-lanes split it reports), E ("Instrument") and F unit R0. The tool's full description is
section 4 of the design draft design-reads (the notes' folder), with the acceptance as revised by attack findings
F1 and F12 (recs-reads Part 2 section A). Read them; they are the spec.

Build `bench/start-reads.ts`, a reporting tool only, no behaviour change in `src/`:
- It opens a COPY of a store (path given on the command line; it copies to a temp directory and never writes the
  original) and prints COUNTS ONLY, never entry text, never ids beyond a short hash if any, never paths: its output
  must be safe to paste into the public repository.
- Per placed lane: the seat's target as C1 defines it (the newest live non-bookmark pointer): its kind, age, rank,
  whether it is on the page, and whether an older pointer with no kind or kind "chapter" exists. Doubled reports per
  page; the 80-prompt arms; status bytes (lane and "all"); /clear packet lengths including chains with runs; the
  startup packet; the C7 split.
- The acceptance (printed as pass/fail lines): the seat's pointer is on the page in every checkout; no page shows one
  report twice; no more than 2 of 80 sampled prompts drop off their page; status in the main checkout at most 10 KB
  and at most 40% of today's size (today's size is this run's own baseline; record it).
- The synthetic arm (one workflow per session in the mature-journal generator) as drafted.
- A new `tests/bench/start-reads.test.ts` on a generated store: the counts, and a test that no entry text from the
  store appears in the output.
- Then RUN it once on this machine's own store (path in your prompt; copy only), and put the output in the hand-over
  as the desktop baseline, after checking it holds no entry text, ids or paths. The laptop baseline waits for the owner.
- Docket: one `[I]` row recording the instrument, its acceptance and this baseline; touches D1717. No behaviour.

Tests: `tests/bench/detector.test.ts`, `tests/bench/start-reads.test.ts`, `npm run typecheck` (it covers
`tsconfig.bench.json`), `npm run lint`, `tests/feature-guards.test.ts`.

Hand-over: `docs/build/beta.6/u10-start-reads-instrument.md`.
