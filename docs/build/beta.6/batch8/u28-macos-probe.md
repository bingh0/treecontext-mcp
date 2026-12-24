# Unit u28-macos-probe: does macOS hold an import's echo over a difference in letter case alone? (ruled 2026-12-02)

Branch `b6/u28-macos-probe`. Docket range D1842 to D1843. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch8/COMMON.md` and the files it names.

## What the owner ruled (recs-smalls, Part 1 item 5, and Part 2 C9)

On macOS an import whose path differs from the file's real name only in letter case might have its echo held:
safe, noisy, and nobody has seen it. Ruled: first one probe on the macOS lane of the matrix. Only if the probe
shows the problem is anything built (a difference in letter case alone counts as the same name there, as on
Windows since D1725; a path through a linked folder never counts).

## Build the probe, and nothing else

macOS cannot be run here. So the probe is a test that runs on every system and REPORTS what it saw, as the rule
for a system we cannot run says: instrument the run first, then fix.

- A test that makes a handoff file `plan.json`, imports it by the path spelled `Plan.json` through the real
  tools door, and reads whether the import's echo is given the word that it read a file (`from_file`) or is held.
  Read how unit u2 tested the Windows rule (`docs/build/beta.6/u2-windows.md`, D1725, its test files) and use the
  same door.
- On Linux the file system keeps letter case apart, so the import fails to find the file: assert that. On
  Windows D1725's rule already folds case: assert that. On macOS assert NOTHING about the outcome: print one
  line the coordinator can find in the job's log, with a fixed marker, saying what happened (found or not found;
  `from_file` given or held; whether the temp folder's file system folds case at all, tested directly by
  creating a file and opening it under another case; what `realpathSync.native` returns for the other spelling).
  The test passes either way on macOS.
- Say in the hand-over the exact marker text and where in the matrix log to look.
- No change under `src/`. A docket row records that the probe exists and what will be decided from it; `[I]`.

Proof: the test green on Linux with the Linux assertion; the same test run with the platform forced to each of
the other two in a unit of its pure parts where that is possible, and said where it is not.

Hand-over: `docs/build/beta.6/u28-macos-probe.md`.
