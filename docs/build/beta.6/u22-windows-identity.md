# u22-windows-identity: hand-over

Branch `b6/u22-windows-identity`, from `beta.6/scoping` (5061fcc). Docket D1810 to D1815, `[V]`, citing the ruling
of 2026-12-24; what is the builder's stands apart in D1822, `[I]` (second fix round). No migration. Nothing was run on
Windows.

## Built

1. **The call's record names the session (D1810).** A rung between the exact ones and the guesses:
   `resolveCcSessionId` takes `callSession` (`src/session-beacon.ts:534`), source `call`. `takeCall` puts the session
   a record names beside its request (`toldForCall`, `src/server/server.ts:553`), and every handler reads its session
   through the request. Nothing is remembered past the call. When the record answers, the marker files are not listed.
2. **The age bound (D1811).** `sessionToldBy` (`server.ts:646`): the tool served, and at most `CALL_SESSION_MAX_AGE_S`
   (120 s, `server.ts:146`), a record read again from those used included.
3. **The process number is not read on Windows (D1812, the design's F7).** `pidRungReadableOn`
   (`session-beacon.ts:458`). A test knob, `clientPlatform`, runs a Windows server on any system.
4. **The heal order (D1814).** The drain runs the session heal, then the writer heal
   (`src/server/ingestion.ts:1172`). The writer heal's refusal of another session's row is untouched. Two things had to
   follow the session, or the swap would have been half a fix:
   - a `session_id` the note named (`src/persistence/store.ts`, `computeEchoHeal`);
   - the lane the insert acted in, read under the displaced session (`writer-heal.ts`, `displacedSessionOf`).
5. **The signs (D1813).** S3 compares sessions as well as agents (`oneConversation`); S1 also looks over the live
   candidates, for Claude Code alone.
6. **The words.** A guess no longer says "No session-start hook placed this session" or "The server knows this call's
   session"; it says why the record did not tell (`caller_record`), a new reason being "too old".
7. **The import** reads the session through its request. Without a usable record its importer is still the guess, and
   nothing corrects it later: a stated limit (README).
8. **D598 ends (D1815)**: its fence entry is in the roads not taken; the exit notice's entry carries the design's
   reasons, the line the mutant row quotes kept.

Documents: `README.md` ("Windows and sessions", with the `/clear` limit), `CHANGELOG.md`, `AGENTS.md`,
`ARCHITECTURE.md`, `docs/session-identity.md`, `docs/security.md`, `features/DESIGN.md`.

## The tests

- **`journal-session-echo.feature`, 7 scenarios** (the design's five, one for the age bound, one for X1), bound in
  `tests/journal/steps/journal-session-echo-u22.steps.ts`. Two recorded sessions (r-search-3, r-search-4), each hook
  under a client that ends with it, so no marker is ever keyed by the server's parent; the client's own requests from
  the request logs. Three things are not recorded and say so in the file's header: the status request (built from a
  recorded PreToolUse), the `supersedes` id, and the note's kind made "bookmark".
- **`tests/session-told-by-call.test.ts`, 27 tests**: the attack's X1 to X7 (60 calls at once), F7, the age bound,
  the import, `session_id`, both signs, and one stated limit.
- **`tests/session-through-wrappers.test.ts`**: three windows on one project, each a process of its own
  (`startClientWindow` in standins.ts, `tests/helpers/standin-window.ts`), the server through the installed launcher and every
  hook through the installed command, the client's shell and the wrapper script, this build compiled behind them. The
  control reads the parents from the files the hooks and servers leave. On Linux and macOS it runs twice: as installed
  (one parent, told `pid`), and with a forking shell above everything (the tree of Windows, told `call`).
- **The 11 tests the attack found** were given call records, none skipped. `session-identity.test.ts` runs its 8 (and one
  that did not fail) for both systems through the knob. The three forks scenarios: `callAt` writes the record of the session
  it calls as, for all twelve of its calls.

Bindings: hollow 0; vacuous 0; half-lit 1 (the scenarios' world is Windows's in its markers, not in its process tree;
the wrapper test lights that half); narrowed 1 (the "/clear" of the age scenario is another recorded session's start,
and the repeated id is the test's: no recording holds one); unlit 1 (that Claude Code on Windows sends the id and runs
PreToolUse first); absent 0 known; mirror 1 (the forks step's expected source asks `pidRungReadableOn`).

## Runs

One file at a time, all green on the final source: the seven files the attack did not run, `echo-heal`,
`session-registry`, `session-identity`, the call-record and caller-recorded files, `field-check`, `search-aside` (45, its
statement count unchanged), `forks-followups`, `forks-followups-events`, `forks-guards`, `feature-guards`, `import-cycles`,
`mutation-table-guard`, `release-notes-words`; the shards session-echo, forks, orchestration, workers,
session-namespace, handoff, namespaces, workflows, runs, reorientation. Typecheck, lint, release-scan clean. No full suite;
`run-manifest.ndjson` gains 7 scenarios at the next one.

Docket lint with the corpus: **144 findings before, 144 after**.

Mutants: `tests/mutants/u22-windows-identity.json`, 24 rows, all RED: the record over an exact rung, the record for another
tool, no age bound, the heals in the old order, the old order with the gate relaxed (the design's own first fix: red
because one window's bookmark is retired), and the rest. They are the revert checks. Two rows of other units
(fx14, fx15, on `callAgreed`) went stale and are re-aimed, RED. 42 more rows of fx6, fx13 and fx14 on the same code are
RED (32 run, 10 already so on unchanged files). The rest of `--changed` was not run.

## What the matrix must show on Windows

I ran the affected files on Linux with the process rung forced off, which is how I know they hold there: before the
fix that gave exactly the attack's 11 failures, and none in 17 other files that read markers.

1. `tests/session-through-wrappers.test.ts`, its one Windows row, "as install wrote it (.cmd)". **This is the proof.** A
   failure in the control ("no hook shares its server's parent") would mean Windows is not as the design says. A
   failure at "the call-record hook decides nothing" is the wrapper or Git Bash, not this change. It is slow there:
   about 40 hook runs, limit 400 s.
2. `tests/session-identity.test.ts`: the rows "on win32" and "on linux" both pass (they use the knob).
3. `journal-forks`: the three "a note the agent writes in ..." rows, told `call`.
4. `journal-session-echo`: the 7 new scenarios. If one fails at `neitherToldByProcess`, or the wrong window reads as the last
   prompted, look first for a process number Windows gave out again between two hooks: a prompt under a dead hook's number
   refreshes that hook's marker and keeps its session.

The changelog no longer says it was tested on Windows (fix round, note 5). It may say so once item 1 is green.

## What surprised me

- The swap alone left two holes (Built, 4). The attack's X6 hides the second: under an ambiguous guess the writer is
  `unregistered`, so its lane never depended on the session. Under one live marker the guess is stamped `self`, and
  a worktree's chapter really does retire main's at the insert.
- The prompt hook on Windows has F7's fault too: `writeSessionBeacon` with `rewrite: false` keeps whatever session a
  reused number's file names, and the start hook could link a `/clear` to it. Not touched: that is unit 2.
- `mutation-check.mjs` reads an empty `replace` as a missing one.

## Choices a reviewer may question

- **120 seconds.** The attack said "a minute or so". A call that waits at a permission prompt is sent after the hook, and the
  import always asks, so I took the larger reading. Past it the call is a guess, as today.
- **S1 over the candidates asks the client's name** (`claude-code`, as recorded). Without it, a Codex call beside a Claude
  window's call in flight would raise a false finding.
- **A branch or a `/clear` while the call ran is not S3's sign.** The brief says only "compare the session too"; a
  subagent's events do cross into the branch's id, and a false finding is not allowed (D571).
- **The two order mutants quote both heals whole.** They will go stale at any edit there; the guard says so.
- **An old record still names the agent** of a session known exactly (D1240 has no bound, and none was ruled for it).

## Claims of the notes found wrong

- Attack, finding 1: "the 'other-session' gate passes by itself" after the swap. Not for a note that named a
  `session_id`: the server had set it to the guess, and it outranks `_cc_session_id`.
- Design, section 3, "a `session_id` in the note's metadata: kept". Kept when it names the caller's own session. One that
  names another is still set aside, as D1664 rules.
- Design, section 7: "about 20 lines of `src/`". It is about 200 added lines, most of them comments.

## Not done

- Unit 2 (the marker keyed by `CLAUDE_PID`) and route 5: ruled out of this unit.
- Notes an earlier build stamped "writer unknown" are not repaired; the changelog says so.
- **A bookmark filed as sure under the one recent window** (no record, the caller quiet for 15 minutes) retires that
  window's bookmark at the insert, and the echo does not put it back. As before this unit, pinned as a limit and in
  the README. A row does not say whether it retired by D241 or because the writer named the target, so the heal cannot tell.

## For the owner

1. The limit just above. Recommendation: leave it. It needs a call with no record, a 15-minute turn and two bookmarks; the
   fix is a mark on every retirement.
2. Whether an import with no usable record should name no importer, rather than its guess. Recommendation: yes, in a later
   unit; it changes what an imported row says on every system.

## Fix round

By a new agent, on the review of round 1 (`review-u22-windows-identity.md`, FIX FIRST). All three findings and all three
notes are taken; none rejected.

1. **A caller's `_cc_session_prev`.** The insert tool drops the store's own session keys (`STORE_SESSION_KEYS` in
   `src/dedup-identity.ts`: that one, `_cc_session_echo_asserts`, `_cc_session_ambiguous`, `_cc_session_candidates`).
   Dropped silently, like the writer's stamps. The review's case is a test, with a chapter and a worktree's session copied:
   no sign, no `_writer_heal_note`.
2. **D1814's "never"** now holds "where several sessions were live", and the row names the limit (one recent session, taken
   as sure), its comment calling it the builder's narrowing. D1810 had the same gap ("flagged as a guess", true only among
   several live sessions) and says both cases. No behaviour changed.
3. **The reason in search and status.** `caller_record` stands in the `scope` block beside `unplaced`, where the session is a
   guess among several, and nowhere else. One function says it for all three replies (`whyAGuess`, `server.ts`). Tests: no
   record, too old, another tool's, no id, and none where the record told the session. The scenario "a call that left no
   record" checks it too.
4. **The surviving mutant** (`filedUnder` without `session_id`): the "worktree's chapter filed as sure" case also runs with a
   `session_id` named, and the row is RED.
5. **The changelog** says the change was tested through the scripts install writes and not yet with Claude Code on Windows,
   which is true before and after the matrix. The coordinator may add the Windows lane when it is green.
6. **"An install last run before beta.5"**, as the review words it.

**Runs**, one file at a time, green: `session-told-by-call` (30), `session-through-wrappers`, `session-identity`,
`call-record-read`, the four caller-recorded files, `echo-heal`, `dedup-rulings`, `lane-door`, `legs-and-runs`,
`checkpoint-cap`, `forks-entry`, `session-registry`, `references`, `search-placement`, `search-aside` (45), `row-integrity`,
`agy-client`, `field-check`, `import-cycles`, `feature-guards`, `mutation-table-guard`, `release-notes-words`; the shards
session-echo, forks, orchestration, workers, session-namespace, handoff, namespaces, workflows. Typecheck, lint and
release-scan clean. Docket lint with the corpus: 144, as before. No full suite; nothing on Windows.

**Mutants:** 6 rows added, 30 in the unit's file, all RED on the committed source (29 run again, the wrapper row already so
on unchanged files). The new ones are the revert checks. fx13's row on status's `takeCall` went stale by this change and is
re-aimed, RED.

**Left as it was, for a reviewer:** a caller's `_cc_session_id` and `_cc_session_src` are still kept where the server knows no
session at all (where it knows one, its own replace them). A copied `_cc_session_src` of `pid` there would keep the
echo out. That is older than this unit and in no finding. Recommendation: drop both at the same door in a later unit,
after a look at which programs without hooks pass them on purpose.

## Fix round 2

By a new agent, on the second review (`review-u22-windows-identity-2.md`, five notes) and the merge gate
(`gate-batch7.md`, items 1 to 6 and the cheap ones). All taken, none rejected. **Item 2 did not need its fallback.** The
one change under `src/` is in `healWriterFromEcho` (`src/persistence/writer-heal.ts`, with three names added to that file's
imports). Nothing was run on Windows.

| Gate item | Review 2 | Done |
|---|---|---|
| 1. The other window's checkout and branch | note 1 | Where the row was displaced, `_worktree` and `_branch` are removed and read from the echo's own registration, as an insert reads them: the session's self, a worker's, else the subagent's own |
| 2. `main` as exact for a session no hook registered | note 2 | Such a row ends as its own insert would have stamped it: `_writer_src` `unregistered`, no `_writer`, `_identity`, checkout or branch; the first stamp in `_writer_stamped`; what it did in its first lane undone; a run it opened stays "not yet known". A second echo changes nothing |
| 3. D1811's promise | note 3 | "where several sessions are live" added |
| 4. The builder's choices | - | Moved out of D1810, D1811, D1813 and D1814 into D1822 `[I]`, with the owner's questions 7 (an old record names the agent) and 9 (the two keys kept), and items 1 and 2; tagged in `features/DESIGN.md` |
| 5. The README on `/clear` | - | It can by chance be linked to an earlier session that is not the one before it; not measured, not repaired yet. The same clause in the changelog, `docs/session-identity.md`, `AGENTS.md` and D1812's comment |
| 6. The changelog's two clauses | - | The list stands beside "a call with no such file"; "a note is corrected a moment later, where the hooks capture the call"; "corrected whole" is now "its session, its writer, its checkout and its branch" |
| Cheap: a failed session heal | note 5 | A test makes the session heal throw and sees the writer healed; a row |
| Cheap: the forks' record writer | - | `leaveCallRecord` in `tests/journal/standins.ts`, with its row in the table |
| Cheap: D1811 `amends D1240` | - | Now a plain structural row that touches both; the lint's list no longer names it |

Review 2's note 4 (the changelog's sentence on testing) stands as written, as the gate says: true before the matrix, and the
entry is released only when the wrapper test is green on the Windows lane.

**Tests:** 9 added to `tests/session-told-by-call.test.ts` (39 now): the gate's four probes that were wrong, the reverse case,
a subagent's note, a run's open, the failed heal, and one stated limit. **Mutants:** 8 rows added (D1822 [1] to [7], D1814
[8]), 38 in the unit's file, all RED, with the three re-aimed rows and every other row on `writer-heal.ts`.

**Found by running, not repaired:** a run opened or closed by a call filed as sure under the other window keeps that window's
name in `opened_by` or `closed_by`, where the two are in different checkouts: the echo names only a run row whose name is
still pending. In no finding. It is in D1822, the README, the changelog and a test. Recommendation: with the mark on retirements
(the gate's owner question 2), in a later unit.

**Left, for a reviewer:** a note filed as sure under a headless worker's session and moved out by its echo keeps that worker's
`_parent` and `_cwd`: both reviews name the two keys only. Read in the source, not run. And the echo of a note folded into
another (`exactStampOf`) still names `main` where no hook registered its session; that is older, and outside the function.

**Runs**, one file at a time, all green: `session-told-by-call`, `session-identity`, `session-through-wrappers` (both POSIX trees),
`echo-heal`, `writer-heal-call-echo`, `dedup-rulings`, `lane-door`, `legs-and-runs`, `checkpoint-cap`, `workflow-runs`,
`background-subagent`, `forks-entry`, `forks-followups`, `session-registry`, `references`, `row-integrity`, `search-aside`,
`feature-guards`, `release-notes-words`, `mutation-table-guard`, `readme-commands`, `import-cycles`; the shards session-echo, forks,
orchestration, workers. Typecheck, lint, release-scan clean. No full suite. **Docket lint with the corpus: 144 before, 145 after**;
the one is D1822's `[inferred]`.

**For the owner:** nothing new to decide beyond the gate's list. D1822 is the row its questions 2 and 4 to 9 ratify.
