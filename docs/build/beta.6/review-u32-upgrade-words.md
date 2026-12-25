# Review, round 1: u32-upgrade-words

Branch `b6/u32-upgrade-words` at a05ad31, against its base 9d2c11e. The builder's worktree is clean and its HEAD unchanged;
only the mutation runner edited it, and restored it. Base and branch were each built in a scratch copy and installed for
Claude Code into throw-away homes. The older server was the published `0.1.0-beta.5` itself, from its global install.

VERDICT: MERGEABLE WITH NOTES

Both fixes do what the brief asks, beside the real released server. Nothing I ran loses an event. There are seven notes.
Notes 1 to 6 are small: tests, words and one line of code. Note 7 is for the gate.

## The audit's reproductions, base and branch

**Finding 1, the first start's words.**

| State of the store | Base | Branch |
| --- | --- | --- |
| nothing runs, no lease | "served by an older treecontext ... Restart every session" | the store's name only |
| beta.5's server runs | the line | the line, "1 event waits" |
| beta.5's server just killed | the line | the line (its leases are live) |
| a second window before the first drain | "1 event ... waits for this version's server" | the same |

beta.5's server gives its leases back when stdin closes and on SIGINT, SIGTERM and SIGHUP, in about 20 ms each. Only
SIGKILL leaves them. So an ordinary quit is not taken for a running server. Not run on Windows.

**Finding 3, `sentback-leg-across-clear`, a brief inserted, 9 s of pause before the `/clear`.**

| | Base | Branch |
| --- | --- | --- |
| door events beta.5's drain replayed at schema 54 | 16 | 0 |
| waiting when it quit | 0 | 18, untouched |
| the subagent's summary | "Review finished, nothing to report." | "REPORT-TEXT: login looks fine." |
| gap rows | 1, and it says falsely that this build's server had migrated the store | 1, the same words, now true |

**Three more upgrades, run on the branch.**

- *Events the released hooks left.* A locked store under beta.5 left 7 events and an outage mark. The upgrade kept 9 more
  under the new name. This build's server replayed them all in order, and nothing was left beside the store.
- *Package files replaced under the running beta.5 server* (the hand-over's "absent" rung). 18 events waited, and this
  build's server replayed them all. The summary is the report, on base and branch alike.
- *A later version's events, this version put back.* The start's line and doctor's `warn` with its fix both appear. With
  2,500 such events the server used 0.25 s of CPU in 10 s.

## Notes

### 1. Five readers of the earlier names have no test

The hand-over's table says that every reader reads both names. That is true: I ran each. But these changes leave every
file I ran green:

| Reads this build's name only | Where |
| --- | --- |
| `anyWaiting`, the outage mark | `src/persistence/held-marks.ts:36` |
| `sessionsWaiting`, the outage mark | `src/persistence/held-marks.ts:86` |
| `clearSessionOutage` | `src/persistence/held-events.ts:521` |
| the sweep of outage marks with no event | `src/persistence/held-events.ts:560` |
| `sweepPendingTemps`, what a dead beta.5 hook left half-written | `src/persistence/pending-events.ts:515` |

The last one matters most. An unswept temp holds back its session's later events for good.

**Fix:** one test with a whole temp, a cut temp and a lone outage mark under the earlier names, and five mutant rows.

### 2. Nothing guards the false line at this build's own schema

Drop `below &&` from `src/hooks/door-hold.ts:135` and all the upgrade, held-event and outage tests stay green. A second
window would then say "still at schema 55, served by an older treecontext" while this build's own server holds the store.
That is the sentence D1864 removes. The code is right today.

**Fix:** a start on a store at the head, with a live lease and another session's event waiting, plus a mutant row.

### 3. The hand-over's "no gap" is wrong

It reports no gap on the branch for the briefed subagent. I got one each time, in two runs by hand and in the unit's own
test world. The gap says that the brief was not handed to the subagent. It is true, and D706 asks for it.

**Fix:** correct the table, and assert that gap in "a briefed subagent sent back for its report across a /clear".

### 4. "At most 90 seconds" is not always so

`heldByServer` (`src/hooks/door-hold.ts:99`) counts any live lease. A retention sweep takes its own, for 300 seconds. I left
one as a kill during a sweep would, 200 seconds old: the start named an older server. It is rare. But D1864, the changelog
and the code comment all give 90.

**Fix:** count only the roles `ns:*` and `drain`, which every running server holds. The 90 is then true.

### 5. D1865 promises more than is built

The row says an event is let in "only by a server of the version whose hook kept it, or a later one". The build compares
schemas. An older version at the same schema still takes the event. This can happen only in an outage, since no upgrade
window exists between two versions of one schema.

**Fix:** say it by schema in the row, as its second half already does.

### 6. One document still has the old name

`src/hooks/README.md:112` says that events wait in `held-events-pending.jsonl`, "which no earlier build reads". Both parts are
wrong now, and were before this unit.

### 7. Going back to beta.5 in the middle of a session costs more than the hand-over says

I went back between a subagent's start and its stop, before this build's server had opened the store, and then forward again.

| | Base | Branch |
| --- | --- | --- |
| beta.5's start and doctor | the start says that 6 events wait | neither says anything |
| under beta.5 | all replayed, the subagent recorded as stopped | 6 events out of its sight |
| after the second upgrade | the same | all replayed, but the finished subagent has no stop on record |

The changelog says that beta.5 cannot say it. It does not say that a subagent cut in two this way reads as not ended.
beta.5 cannot be changed, and the new name is what the brief asked for, so this is not a defect of the build.

## For the gate: choices made, all stated in the rows or the hand-over

None changes a row marked `[V]`. DOCKET.md only gains D1864 and D1865, both `[I]`. D706 and D711 are as they were.

1. **Going back to beta.5 hides the waiting events** (note 7). Before, beta.5 took them in. *Recommendation:* accept it; the
   other choice is the wrong summary for everyone who left a server running.
2. **A session with a later version's event stays behind it.** Example: you go back one version and resume that session. What
   its subagents do is then not journaled until the later version returns. The start line and doctor say that events wait,
   not that new ones will too. *Recommendation:* accept it, and add those words to the line.
3. **`stores merge` now refuses for a later version's session end or failure too.** It used to copy those.
4. **The line lost the words "of subagents and workflows"**, because the one event of the ordinary case is a session's start.
5. **A killed server is still named until its lease runs out.** The hand-over puts this to the owner. I agree with leaving it.

## The rungs

| Rung | What ran |
| --- | --- |
| Far side | the published beta.5 server, hooks and doctor, by hand: quit, killed, left running, its files replaced, put back |
| Mutation | the unit's 24 rows, all RED. 11 of mine: 5 RED, 6 survived every file I ran (notes 1 and 2) |
| Execution | the recordings through the commands that install wrote. Part 2 reverted alone in a scratch clone: it compiles, and the D1864 tests pass |
| Not run | Windows, macOS, a live Claude Code, the full suite |

Counts: hollow 0, half-lit 1 (note 1), vacuous 0, narrowed 0, unlit 1 (beta.5's own drain is seen by hand only), absent 1
(note 2), mirror 1 (the stand-in's drain is this build's own, held to schema 54; its header says so).

Provenance: the client's events are recorded. The older server in the suite is a stand-in, and its two leases match what I
read beside the real one. The later version's events are hand-written, since no such version exists.

## Tests

All green, one command at a time. The load was between 8 and 56, and nothing had to be run again.

- `upgrade-window-older-server`, `upgrade-window-ledger`: 52. `upgrade-window`, the held-events recovery, publication and
  retention files, `hooks/held-events`, `clear-in-flight`: 117.
- The mutation-table guard, feature guards, release-notes words, hook imports, `held-events-temp-place`,
  `held-events-prompt-turn`: 53.
- `journal-clients`, the whole shard: 65. `journal-workflow-continuity` by name, the upgrade and outage scenarios: 7 and 8.
- Typecheck, lint and release-scan clean. Docket lint with the corpus: 149, the four new ones the `[inferred]` marks of the
  two rows. No home path, host or account name in the new files.

**Merging:** against today's `beta.6/scoping`, only `features/DOCKET.md` conflicts, where both sides append rows.
`b6/u24-columns-retention` also conflicts in `tests/journal/standins.ts`. `run-manifest.ndjson` waits for the full run.
