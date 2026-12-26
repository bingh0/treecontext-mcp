# Unit u46-summary-preview-workers: a compaction summary's preview shows the summary, and a worker's summary is its own

Branch `b6/u46-summary-preview-workers`. Docket range D1911 to D1914. Base: `beta.6/scoping` with batch 12 merged (the
commit your prompt names).
Rules: `docs/build/beta.6/batch12/COMMON.md` and the files it names. Findings: `gate-batch12.md`, "For the owner" items 1
and 2; unit u41's hand-over (`docs/build/beta.6/u41-compaction-summary-lane.md`, its questions 1 and 3) and its review.
Not ruled by the owner in these words: both follow from his ruling of 2026-12-26 (a subagent's compaction summary is found
in its own lane, with a bounded preview), by the coordinator's reading. Every row is `[I]` and says so; both fixes are one
commit each, so that either can be dropped alone.

## What is wrong

1. **The preview shows the wrong part.** Claude Code writes its working notes in `<analysis>` and then the summary in
   `<summary>`. u41's preview is the entry's first 1,000 characters. In two of the five recorded summaries, and in the
   reviewer's run of the built program, it ends before the summary begins: a hit shows nothing of what was summarised.
2. **A headless worker's own compaction summary is found by the session that started it.** A worker started through the
   ticket door (`treecontext run`) is a session of its own in its own lane (`workerLaneOf`); when its conversation is
   compacted, its summary is returned by the starting session's search beside its report. u41 left it because the ruling
   named subagents.

## Fix

1. The preview of a compaction summary starts where the summary itself starts: after the opening `<summary>` tag where the
   entry has `<analysis>` before it, read from the row at read time (nothing is stored or rewritten, as u41 has it), and
   from the entry's start where the tag is missing or the shape is another (a later client, Codex CLI's own compaction,
   an imported row). The marker still says how much is left out, counted truly on both sides (u41's review, note 1: the
   conversation window's count), and the export gives the entry whole, notes included. A summary whose text merely quotes
   the tag in its body is not cut there: bind it.
2. A worker's compaction summary is read as a subagent's is: in the worker's lane, left out of the starting session's
   lane search and counted in `trails`, found by scope "all" and by the worker's trail and its run's read; the fold of a
   summary delivered again (D1784) holds in the worker's lane alone. Find out first, by a run through the real ticket door
   with a recorded PostCompact of a `claude -p` child, where the row lands today and under which stamp; say it in the
   hand-over. Codex CLI's and Antigravity CLI's workers: say what their compaction sends, if anything, from the recordings
   in the repository, and build only what a recording shows.
   A worker's report (its summary row) is NOT changed: the starting session still finds it.

## Proof

- The five recorded summaries through what install wires: each hit's preview holds words of the `<summary>` part; the
  two that failed are red without the fix. A property over the tag's absence, its place and a quoted tag.
- A worker through the real door (`spawnWorker` with the stand-in process of `tests/journal/standins.ts`, its payload from
  a recording), compacted: the row by direct SQLite inspection, the starting session's search, scope "all", the trail.
- Scenarios beside u41's; mutant rows; a census: every recorded PostCompact has exactly one row, in the lane of the agent
  or worker it names, else the session's.
- Typecheck, lint, the docket lint with the corpus, release-scan, the mutation-table guard, the test files that name
  what you change.

Hand-over: `docs/build/beta.6/u46-summary-preview-workers.md`.
