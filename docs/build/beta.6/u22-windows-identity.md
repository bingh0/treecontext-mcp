# u22-windows-identity: hand-over

Branch `b6/u22-windows-identity`, from `beta.6/scoping` (5061fcc). Docket D1810 to D1815, all `[V]`, citing the ruling
of 2026-12-24; what is the builder's inside each row is named in its comment. No migration. Nothing was run on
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

The changelog says "tested on Windows through the scripts install writes". That is true only once item 1 is green.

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
