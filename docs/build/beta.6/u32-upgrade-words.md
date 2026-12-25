# u32-upgrade-words: hand-over

Branch `b6/u32-upgrade-words`, from `beta.6/scoping` at `9d2c11e`. Two fixes, one commit each, then this file.
Both are from the audit of 2026-12-24, subject 1 (the upgrade): finding 1 (D1864) and finding 3 (D1865).
Part 2 can be dropped alone (its rows, docket row and changelog bullet are in its own commit). Part 1 cannot be dropped
and part 2 kept: part 2's tests use part 1's stand-in server and steps file.

## Built

**1. The first start says that an older treecontext serves the store only while one does (D1864).**
`waitingLine` (`src/hooks/door-hold.ts:117`) asks for a live lease in the store, not for the schema number alone. This
build's server migrates before it takes a lease, so a live lease on a store below the head is an older server's.

| At a session's start | Said |
| --- | --- |
| an older server holds the store | the line, as before |
| none does, only this session's own start waits | nothing |
| none does, other events wait | that they wait for this version's server |

The line also called every event one "of subagents and workflows"; the one event of the ordinary case is a session's
start, so those words are gone.

**2. What waits for this build is let in by this build (D1865).**

- *Where the released drain does not look.* Events are kept under `held-events-kept.d`, and the outage and told marks
  under `held-events-kept-outage` and `held-events-kept-told` (`src/persistence/pending-events.ts:53-81`). The marks had
  to move too: beta.5's drain clears both under the old names wherever it finds no event of the session.
- *The schema it waits for.* Each event carries `needs` (`src/persistence/held-events.ts:118`), the schema of the build
  whose hook kept it. A drain below it leaves the line as it is, with no attempt counted, and every later line of its
  family behind it (`held-events.ts:921`, `:995`; the drain's own schema from `src/server/ingestion.ts:740`).
- *What no server of this build can take in* (a later version kept it, then this one was put back) is said, by
  `heldForLaterBuild` (`held-events.ts:738`): once at a session's start, in doctor's "Held events" row (`warn`, with what
  lets it in), and in the refusal of `stores merge`.

Source growth of part 2: 87 lines of code, 136 lines with comments, 46 removed. No ruled row is touched; D706 and
D711 are what this holds the build to.

### Every reader of the directory, from the source

| Reader | Goes through | Reads both names |
| --- | --- | --- |
| a session's waiting mark (its directory), `sessionsWaiting` | `sessionDirExists` | yes |
| the order rule: a later event waits; its number follows the highest | `sessionsWaiting`, `nextSeq` | yes |
| a hook's cheap look, `anyWaiting`, `pendingLedgerExists` | `pendingDirExists` | yes |
| the size bound, `pendingBytes` | `pendingFileBytes` | yes |
| the drain's tick; temps of a dead writer; empty directories | `listPendingFiles`, `sweepPendingTemps`, `removeEmptySessionDirs` | yes |
| `readPendingLines`: doctor, a session's start (count, `/clear` chain), the prompt door, a fork's link, a merge's refusal and copy, the fold memories' expiry in `store.ts` | `listPendingFiles` | yes |
| the outage's marks: read, and cleared | `heldPlaces` | yes |
| the told marks | read under the new name only, cleared under both | see below |
| doctor's "Held events place" (`untrustedHeldPlaces`) | `heldNames` | yes |
| the set-aside file `held-events-set-aside.jsonl` | one name, unchanged | nothing replays it, so no other build can take from it |
| the retention valve | reads the `held_events` table, never the directory | not a reader |

Told marks: a session told by beta.5's hooks may be told once more by this build's. The words differ, so I left it.

## What the developer sees with a server that was killed

A server that quits gives its lease back at once. One killed outright does not: its lease stays live until its time runs
out, 90 seconds after its last heartbeat (60 for the drain's own). A start inside that time still says that an older
treecontext serves the store. After it, nothing is said. The changelog says so.

## By hand, the published 0.1.0-beta.5

Its global install, run as install wires it (`serve --transport stdio --capture --debug --lexical`), in a throw-away home,
with the hooks of this branch and then of the base; the recording `sentback-leg-across-clear`, the brief inserted through
that server, 8 s of waiting before the `/clear`.

| | This branch's hooks | The base's hooks |
| --- | --- | --- |
| first start beside the server | the line | the line |
| events waiting after the 8 s | all, untouched | none: the released drain took them |
| door events it replayed at schema 54 | 0 | 16 |
| a start after it quit | "18 events ... wait for this version's server" | "served by an older treecontext" (false) |
| a start just after a kill | the line (its lease is live) | the line |
| after this branch's (the base's) own server ran | 19 replayed, all by it, no gap, nothing left beside the store | 19 in all, 16 or more of them by the released server; 1 gap |
| the subagent's summary | its report | its closing sentence |

Its leases were the two the stand-in takes: `ns:project` for 90 s and `drain` for 60 s.

## Surprises

- **My stand-in's drain was hollow at first.** A mutant that took the schema rule out of the drain survived: the stand-in
  could not replay anything at schema 54, since the replay opened the store with this build's whole ladder. It now runs
  on the ladder cut at 54 and does replay without the rule (rows 4, 18 and 19 are RED).
- **My first run by hand proved nothing about the drain either.** Without `--capture` the server drains nothing. The table
  above is the run with install's own arguments.
- **An older server on an empty store loses it to the newer hooks.** `bootstrapFreshStore` brings a store with no entry and
  nothing staged up to this build's schema, whoever holds it, and the older server's tools then answer "This store was
  migrated by a newer treecontext ... Restart this session to use it". That is its design, it is loud, and nothing can be
  lost from an empty store. Not changed.
- Two rows with an empty `replace` were refused by the mutation runner. They are fixed.

## Choices a reviewer will question

- **Two safeguards, not one.** The new name protects from beta.5's drain, which knows no rule. `needs` protects from every
  version from this one on, so the name need not change again.
- **`needs` is this build's schema, not the lowest that would do.** What acts on an event is the code of the build that
  kept it, and D706 says that build's drain replays it.
- **At a start, events for a later version are said in place of the other line.** That wait never ends by itself. Doctor
  says both.
- **Doctor and the merge read families without the store's `/clear` links** (`heldForLaterBuild(null, ...)`), so there a
  session linked only by the store may be counted as this version's. The drain and the start read the links.
- **The later version's lines are read again at each tick**, as any blocked line is, within the 32 MiB bound.

## Claims of the brief that did not hold as written

- "The set-aside files, the valve" as readers of the directory: neither is (table above).
- "Hook first in 9 starts of 10": the audit's count. I did not count again; the tests take that order.

## Limits that stay

- Going back to `0.1.0-beta.5` after this version's hooks kept events and before its server opened the store: beta.5 says
  nothing of them. They wait until this version opens the store again. The changelog says so.
- Four more file checks (`stat`, no read) for each hook that finds no event waiting. Not measured.

## Tests

Load on the machine was 25 to 50 throughout. Nothing had to be rerun for time or a lock.

| Run | Result |
| --- | --- |
| `tests/upgrade-window-older-server.test.ts` (new) | 7 passed |
| `tests/upgrade-window-ledger.test.ts` | 45 passed |
| `tests/upgrade-window.test.ts`, `tests/held-events-recovery.test.ts` | 22 passed |
| `tests/held-events-{temp-place,prompt-turn,publication,retention}.test.ts` | 84 passed |
| `tests/hooks/held-events.test.ts`, the session-start, workflow and fork-start outage files | 96 passed |
| subagent-endings, forks-followups-entry, forks-guards, post-compact-hook, run-by-pass | 198 passed |
| both guards, release-notes-words, schema-write-guard, clear-in-flight, field-check, packet-client-envelope-turns | 220 passed |
| `journal-workflow-continuity` by name: D706, D1864 (3), D1865, the outage scenarios | 11 passed |
| `journal-clients` shard (the README changed) | 65 passed |

The four held-events files, the upgrade-window files and the outage files ran before the stand-in's drain was put right.
Only the new test file and the D1865 scenario use that drain, and both ran again after it, as the mutants' controls.

- Mutants: `tests/mutants/u32-upgrade-words.json`, 5 rows for D1864 and 19 for D1865, 24 RED. They are the revert checks
  too: rows D1864 [1] and D1865 [1], [2], [3] put the old behaviour back.
- Typecheck and lint clean. Release-scan clean. Docket lint with the corpus: 145 before, 149 after, the four new ones the
  `[inferred]` marks of D1864 and D1865.
- Re-aimed, not weakened: in `tests/held-events-temp-place.test.ts`, literals of the old directory name became
  `HELD_PENDING_DIR`, and one count of places now reads this build's own two. A new case covers the earlier name's place.
- The false case in `tests/upgrade-window-ledger.test.ts` now has a live older server, with new tests for the starts with none.

## The new bindings on the failure ladder

| Rung | Count | |
| --- | --- | --- |
| hollow | 1 found, fixed | the stand-in's drain, above |
| half-lit | 0 | |
| vacuous | 1 found, removed | a check of untrusted places on a store that does not exist |
| narrowed | 0 | |
| unlit | 1 | the published server's own drain is seen by hand only; the suite asserts that nothing stands under the names it reads |
| absent | 1 | package files replaced under a running beta.5 server: the audit ran it on the base; I did not run it on this branch |
| mirror | 1 | the stand-in's drain is this build's drain held to schema 54, so it shows the rule, not beta.5's code |

## Not done

- No full suite (the batch's rule). No run on Windows or macOS. No run with a live Claude Code.
- No scenario for "this version put back over a later one": unit tests only, since no such version exists yet.

## For the owner

- **D1864 and D1865 are `[I]`**, for your read. Neither amends a row of yours.
- **A killed server is named for up to 90 seconds.** Example: the terminal is killed, you upgrade within a minute, and the
  first start asks you to restart every session. The start could also check whether the holder's process still exists on
  this machine. Against: a process number can be reused, and a store on a shared disk has holders on other machines. My
  recommendation is to leave it, since it corrects itself in under two minutes.
