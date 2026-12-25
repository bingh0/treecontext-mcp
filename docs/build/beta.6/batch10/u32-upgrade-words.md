# Unit u32-upgrade-words: the first start after an upgrade says what is true, and an older server leaves alone what waits for this one (audit subject 1)

Branch `b6/u32-upgrade-words`. Docket range D1864 to D1868. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch10/COMMON.md` and the files it names. Findings: `1-upgrade-verified.md`, 1 and 3.

## Fix, one commit each

1. **"Served by an older treecontext ... Restart every session" is said only while an older server holds the store**
   (finding 1): `waitingLine` in `src/hooks/door-hold.ts` reads a live row of `leases`, not the schema number alone; where
   none is live and only this session's own start waits, nothing is said. D706, D711. Say in the hand-over what a server
   killed outright does for the life of its lease. `tests/upgrade-window-ledger.test.ts` asserts the false case today:
   give it both rows.
2. **What waits for this build is replayed by this build** (finding 3). D706: "once this build's server has migrated the
   store its drain replays them". Two parts: the hooks keep a door event where the released `0.1.0-beta.5` drain does
   not look (a new directory name; the present name still read by this build, for what is already there); and each event
   records the schema its build needs, and a drain leaves a line that needs a higher one than its own. Every reader of
   the directory goes through the same functions: the waiting marks, the session's order rule (an event waits while an
   earlier one of its session waits, in either place), doctor's "Held events" row, a merge's refusal, the count at a
   session start, the set-aside files, the valve. List them from the source and say for each that it reads both.
   A line that no build here can ever take must not wait silently for good: say what the developer sees.
   This is the part a later release may take instead: if it cannot be done without touching a ruled row, or it grows past
   about 150 source lines, stop after part 1 and say why.

## Proof

- Part 1: the start hook beside a live older server (the line), after it quit (none), on a store nothing holds (none),
  at the order a client starts them (the hook first in 9 starts of 10).
- Part 2: a window at the schema of the release with a drain held to that schema over the same directory: nothing is
  replayed, nothing lost, and this build's drain then replays all, in order. A store that already holds events under the
  old name. The recording `sentback-leg-across-clear` with the pause the verified report describes: the subagent's
  summary is its report. The real released build, from its global install, in a throw-away home, once by hand.
- Mutant rows; `tests/upgrade-window*.test.ts`, the held-events and pending-events test files, the outage files that name
  a function you change, the upgrade scenarios of `journal-workflow-continuity` by name.
- Typecheck, lint, the docket lint with the corpus (145 on this base), release-scan, the mutation-table guard.

Hand-over: `docs/build/beta.6/u32-upgrade-words.md`.
