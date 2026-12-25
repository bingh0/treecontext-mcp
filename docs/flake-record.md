# Flake record

A red test with no product bug behind it is a flake. One flake is noise. The same cause twice is a pattern, and a
pattern is a thing to fix once instead of rerunning each time. This file keeps one row per cause so a repeat shows.

## Adding a row

When a test goes red and the cause is the machine or the clock, not the product, add a row at the end of the table
before you rerun:

- Test: the file and the test's name.
- System: where it failed (the OS and whether CI or a local run), and the CI run id with the attempt, or "local full
  suite".
- Class: the cause in a few plain words (a wall-clock bound too thin for a loaded runner, a count that depends on
  elapsed time, a limit too short for a slow setup). Reuse a class's words when it is the same class, so a search
  finds the repeat.
- State: open, or closed, and the commit that closed it.

If a failure repeats a row already here, do not add a row. Add the run to that row's System cell.

## Rows

| # | Test | System | Class | State |
|---|---|---|---|---|
| 1 | `tests/hooks/hook-deadline.test.ts`, "session-start's snapshot claim is staged within what is left of the connection that read it": waited 1012 ms against a 1000 ms bound | macOS, CI run 47064386507, attempt 1 | A wall-clock bound with a thin margin on a loaded hosted runner. The bound guards a wait that has no bound at all, so the margin may be wide. | Closed in tests by unit u15-flake-residue (beta.6 batch 4): `HOOK_WAIT_MARGIN_MS` in `tests/helpers/platform.ts`, 400 ms on a developer's machine and 1500 ms where `CI` is set; the two other bounds of that file with the same shape (the staging write behind an open connection, and `SLACK_MS` of the wait on a real store) take it too. D1775. |
| 2 | `tests/search-aside.test.ts`, "statement preparations for a session search stay constant beside 1,000 unrelated helpers": 42 against 41; the test took 13.9 s where it takes about 1 s | Windows, CI run 47122449917, attempt 1 | A count that depends on elapsed time. The server reads the store's schema version again once `SCHEMA_CHECK_TTL_MS` (5 s) has passed, which costs one statement preparation. A slow stretch between the baseline and the measurement put that read in the measurement. Reproduced by holding the test 5.3 s there. | Closed in tests by unit u15-flake-residue: each search in the test runs with the clock held at one moment taken before the warm-up. D1775. |
| 3 | `tests/workflow-outage.test.ts`, the `afterEach` at vitest's default 10 s hook limit | Windows, CI run 47176806567, both attempts | A limit too short for a slow cleanup on a loaded Windows runner (under 1 s on Linux). | Closed by 732378f (60 s). |
| 4 | `tests/journal/shards/journal-workflow-continuity.test.ts`, the two install scenarios over the local 120 s limit | Local full suite on Linux under Node 24, three times on 2026-12-03; never in CI (the limit there is 600 s) | A limit too short for a slow setup on a loaded machine: each scenario installs for real and replays every recorded event. | Closed in practice. Measured alone: about 24 s each under Node 26.14.0, 38 to 61 s under Node 24. Seen again on 2026-12-25 in a local full suite under Node 26.15.1 that took twice its usual time (load average about 35 on 20 threads, several projects testing at once): 151 s each there, 86 and 88 s each when run alone on the same loaded machine, both passed. If the scenarios fail on a quiet machine, the fallback that was NOT built, and waits for the owner's word, is to fire one recorded event per distinct matcher value in place of every recorded event. |
| 5 | `tests/server/codex-install-shapes.test.ts` (four tests of "the real Codex on PATH") and the `journal-clients` shard, "the command doctor's Codex row names makes its headless workers ready": `spawn codex ENOENT`, and install saying Codex's version could not be read | Local full suite on Linux under Node 26, 2026-12-24 | A client on PATH that changes during the run: Codex CLI reinstalled itself (a new version) four minutes into the suite, and for a few seconds the command did not exist. These tests run the real client. Both files passed alone straight after, 134 of 134. | Open: seen once. No fix; a repeat is a reason to run the suite with the client's self-update off, not to stop running the real client. |
| 6 | No test: the job `test (macos-latest, node lts/*)` | macOS, CI run 51663492078, attempt 1 | A hosted runner that was never provided: the job waited fifteen minutes in the queue, ran no step and was cancelled by the host, which marks the whole run failed. | Not a test's to close. The job alone was run again (attempt 2) and passed. A repeat is a reason to re-run the job, never to read the run as red. |
| 7 | `tests/ticket-door.test.ts`, "(b) a background process that writes to stderr after the run settled is not sent SIGPIPE (D397), the stream handed on": heard `''` where `'late\n'` was expected | Local full suite on Linux under Node 26.15.1, 2026-12-25, the run of row 4's repeat | A test that reads too early: it waits for the file the background process writes last, then looks at once at what the parent has read from the pipe, which on a loaded machine the parent's event loop may not have read yet. | Open. The file passed alone straight after, 68 of 68. The fix is the test's: wait, bounded, for the heard text as it waits for the file. |
| 8 | `tests/sandboxed-workers.test.ts`, "bwrap without --proc" and "unshare --pid --fork without --mount-proc: records its own worker's start, and a reader outside leaves the running worker live": the registration's `pid` was null | Local full suite on Linux under Node 26.15.1, 2026-12-25, the same run | Probably a test that reads the registration before the door has recorded the worker's process; not shown by a run. | Open. The file passed alone straight after, 22 of 22 and one skipped. To settle: hold the door's write and see the same failure; then wait, bounded, for the `pid`. |
