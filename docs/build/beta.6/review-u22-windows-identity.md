# Review, round 1: u22-windows-identity

Branch `b6/u22-windows-identity` at 939bdee, against `beta.6/scoping`. Read-only in the builder's worktree; the
simulations, the mutants and the comparison with the base ran in a scratch copy, now deleted. Nothing was run on Windows.

VERDICT: FIX FIRST

The design is built, and every finding of the attack is in the diff. What must change first is small: a key the heal now
trusts can be the caller's own word (finding 1), and two docket rows promise more than the build does (findings 2, 3).

## Findings to fix first

### 1. The heal trusts a `_cc_session_prev` that a caller wrote (every system, new in this diff)

`src/persistence/writer-heal.ts` `displacedSessionOf` reads `_cc_session_prev` as "the session heal has just displaced
this". The insert tool does not drop that key from a caller's metadata: it is not in `WRITER_STAMP_KEYS`, nor in the
deletes in `server.ts`. An agent that copies an exported entry's metadata onto a new note brings it along, and every
note healed from a guess carries it.

Ran, on a server told by its client's process (`clientPlatform: 'linux'`), sessions A and B, the record and the echo
both naming A, the note inserted with `metadata: { topic: 'x', _cc_session_prev: 'B' }`:

| Tree | Session source | `call-echo` finding |
|---|---|---|
| base | `pid` | none |
| branch | `pid` | **raised**: "the echo ... named another agent or session than the call's own record had" |

That is the false finding the builder's own D1813 comment says is not acceptable. The insert-time lane is then read
under the copied session too: with a worktree's session copied, a chapter that had moved nowhere got the
`_writer_heal_note` "stamped main (call) at insert; its echo names main" and entered the undo steps.

Fix: drop the store's own session keys at the insert tool (`_cc_session_prev`, and with it `_cc_session_echo_asserts`,
`_cc_session_ambiguous`, `_cc_session_candidates`, which only the store writes). Dropping at the door is the repository's
rule for such keys. Add the case above as a test and a mutant row.

### 2. D1814 says "never" of something a test in the same diff shows happening

`features/DOCKET.md` D1814 `[V]`: "a bookmark filed by a guess under another window's session never retires that
window's bookmark, before or after its echo, nor is retired by it". `tests/session-told-by-call.test.ts`, "a stated
limit": with one recent marker (`beacon-unanimous`, which `session-beacon.ts` itself lists among the guesses), A's
bookmark retires B's at the insert and the echo does not undo it. The README and the hand-over say so; the docket row and
its comment do not. The charter wins over the README, so as written the build breaks its own row.

Fix: say in D1814 that this holds for a guess among several live sessions, and name the limit (one recent session, taken
as sure), marked as the builder's narrowing. Leaving the behaviour as it is, is right: it predates the unit, and it is
already under "For the owner".

### 3. The reason is said by the insert's reply only

D1810 `[V]`: a call with no usable record "stays as today ... and the reply says that nothing named the session and why".
D1811 `[V]`: "the reply says the record was too old". Ran, two windows live:

- search with a record 500 s old: `unplaced: "... its session id is ambiguous on this machine, so the search covers the
  whole store"`, no `caller_record`;
- status with no record: the same words, no reason.

Only the insert's reply carries `caller_record`. A developer whose client sends no id, the case the changelog asks to be
reported, sees no reason on the first call he makes. Status throws its `takeCall` result away.

Fix: put `CALL_RECORD_WHY_KEY` in the `unplaced` block of both replies where the session is ambiguous (search already
holds `told.why`; the insert's `?? CALL_RECORD_WHY.stale` applies to both), with a test each. This adds a key and does not
change the layout, which belongs to a later unit. If the fixer reads that boundary differently, narrow the two rows to
the insert's reply instead.

## Notes (cheap, worth doing in the same round)

4. **A surviving mutant.** `writer-heal.ts` `filedUnder`: with the `session_id` half removed, all 27 tests of
   `session-told-by-call.test.ts` stay green. The half matters where a note named a `session_id` and was filed as sure
   under another lane's session. Run the "worktree's chapter filed as sure" case with a `session_id` in the metadata, and
   add the row.
5. **The changelog says "This was tested on Windows through the scripts install writes".** Not true yet; the builder says
   so too. For the coordinator: do not release that sentence before `session-through-wrappers` is green on the matrix.
6. **The changelog's "an install that has not been re-run since beta.5"** reads as if a beta.5 install lacked the hook.
   beta.5 wires it. Say "an install last run before beta.5".

## The attack's findings, one by one

| # | Finding | In the diff | Checked by |
|---|---|---|---|
| 1 | Heal order; X1, X2, X6 as tests | Yes: `ingestion.ts` runs the session heal first, the writer heal's gate is unchanged | ran; the old order is RED, and so is the old order with the gate relaxed; the seven files the attack had not run are green |
| 2 | A wrong `call` session healed with its writer; S3 compares sessions | Yes, apart from finding 1 | ran X3, X5; mutants RED |
| 3 | Age bound, the used records included | Yes, 120 s for both paths | ran; my mutant that refreshes only the re-used record's age is RED |
| 4 | The Windows lane; none skipped | Yes: the 11 tests have records | ran with the process rung forced off, below |
| 5 | Question 3 to the tester | Not code | - |
| 6 | Unit 2 waits | Not built; only the stand-in sets `CLAUDE_PID` | read |
| 7 | The row says what `call` means; the import | Yes: D1810's text; the import reads through its request, the no-record case a stated limit | ran; mutant RED |

The rest of the brief: F7 done on the server's side. The README states the `/clear` limit. The fence entries are as asked and
the line the mutant row quotes is kept. Route 5 not built, no migration, nothing of u23's files touched.

## Rungs

**Boundary inventory (read).**

- The client's request id: recorded, Linux only.
- The PreToolUse payload: recorded for the scenarios and the wrapper test, hand-written fields in
  `session-told-by-call` and the forks replays; both say so.
- The process tree: the wrapper test's own processes, and on POSIX an inserted shell.
- The echo: recorded in the scenarios, staged by hand in the lower tier.
- The status request: built from a recorded PreToolUse, said in the header.
- The domain of "every reader of the session": I listed the callers of `resolveCcSession`. All eight tool handlers take
  the call first, and every read of the session goes through the request.

**Far side.**

- The three-window test ran through the installed launcher and wrappers, both POSIX trees, with its control on the parents: green.
- Windows simulated: `pidRungReadableOn` forced to false, 88 files that name the changed functions, keys or replies, then
  `journal-workflow-continuity`, `session-start-outage` and the whole design tier. 13 tests failed. 11 are the rows that
  ask for `linux` by name (or the resolver's own test of the function) and so contradict the forced value. One is the
  table guard on the edited line. One is `codex-turns`' 3-second case, green in the unmodified run.
  So no other test there rests on the process rung.
  `row-integrity`, which also names the session keys, was left out of the simulation (slow); it is green unmodified.
- **Not run:** real Windows, and any client.

**Base against branch.** Nine cases beyond the attack's, on both trees: no session known at all; a chapter, a bookmark
and a worktree under it; a subagent's bookmark filed as sure. No regression. Better than the base: two bookmarks written
while the server knew no session now leave one live, where the base left both.

**Mutation.** The unit's 24 rows run again from scratch: 24 RED, 0 survivors. Four of my own: 3 RED, 1 survivor (note 4).
The 42 rows of other units and the two re-aimed ones were not run again; the table guard is green.

**Tests.** 93 files, 2451 tests, all green in the worktree, unmodified: every test file naming a changed function,
constant, key or reply string, 13 charter shards, `mutation-table-guard`, `feature-guards`, `release-notes-words`,
`search-aside`. Then the wrapper file. Typecheck, lint and release-scan clean. Docket lint with the corpus: 144 on the
branch, 144 on the base. No full suite.

**Counts.** Hollow 0; vacuous 0; half-lit 1 and unlit 1, as the builder says; narrowed 2 (his, and D1814's "never",
finding 2); absent 2 (the caller's `_cc_session_prev`, finding 1; the reason in search and status, finding 3); mirror 1.

## Did the builder decide what was the owner's?

The length of the bound, the client name on S1, the branch as one conversation and the reply's words are marked as his in
the rows' comments and are within the brief. Finding 2 is the one place a limit of his is not marked in the row. Nothing
private is in the diff.

## The matrix

The hand-over's section is right and complete. Item 1 there is the only proof that the tree on Windows is as designed.
