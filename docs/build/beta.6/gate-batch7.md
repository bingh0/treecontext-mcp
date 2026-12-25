# Gate: beta.6 build batch 7, unit u22-windows-identity

Read on 2026-12-24 by a fresh reader, against `beta.6/scoping` at 1546e98. Branch tip `b6/u22-windows-identity`
344a6df, branched from 5061fcc (the base has moved by one commit, the run manifest). Two reviews: round 1 FIX
FIRST, fixed; round 2 MERGEABLE WITH NOTES, five notes, no fix round after it. Unit u23-interrupt (`b6/u23-interrupt`,
dfe3c1f) is not judged here; it was merged beside this unit in the scratch clone to see what the two do to each other.
Nothing was run on Windows, by anyone.

While this was read the base moved to 48056dd (one line in `docs/flake-record.md`); the branch still merges onto
it with no conflict.

| Unit | Verdict | In one line |
|---|---|---|
| u22-windows-identity | FIX FIRST | Built as ruled, with every finding of the attack. Before the merge: a note the echo moves out of another window's session still carries that window's checkout and branch, and where the echo's session was registered by no hook it is named `main` as exact; one docket row promises a reply the build does not give; the builder's own choices stand in rows marked as the owner's; and the README says of a `/clear` on Windows something that is not always true. |

No call is answered for the wrong session by this change, no stored byte is lost, nothing of install changes, and
nothing private is in the diff. The fix round is small. The unit can merge on its fixer's hand-over with no further
gate round, on the conditions under "Merge after the fix".

## What I ran, and what I did not

In a scratch clone outside the repository. The repository's branches, index and worktrees were not changed.

- **Merge.** The branch alone merges onto `beta.6/scoping` (1546e98) with no conflict. Beside u23: three conflicts,
  `CHANGELOG.md`, `features/DESIGN.md`, `features/DOCKET.md`, each two units adding lines at the same place;
  keeping both sides resolves them.
- **On the merged tree (base, u22, u23):** typecheck held at 0; lint clean; release-scan clean (1418 tracked files);
  my own search of the added lines for home paths, host, account and user names: none; the tester is not named.
- **Docket lint, with the corpus** (`npx docketry lint features/DOCKET.md --corpus features`): 144 on the base, 144
  on the branch, 149 merged with u23. The five are u23's `[inferred]` marks (D1817 to D1821). This unit adds none.
- **`tests/mutation-table-guard.test.ts`:** green on the merged tree, so no row of either unit is stale beside the
  other. u23 re-aimed two rows of `fx19-words.json` and this unit changed the fence text another row of that file
  quotes; they do not touch.
- **Tests on the merged tree,** one command at a time, all green: the guards (`mutation-table-guard`,
  `feature-guards`, `release-notes-words`, `readme-commands`, `instructions-drift`, `import-cycles`,
  `hand-kept-event-lists`, `claude-event-list`: 120); `session-told-by-call`, `session-identity`,
  `session-through-wrappers` (both POSIX trees), `hooks/interrupt`, `search-aside` (150); the shards
  `journal-session-echo`, `journal-forks`, `journal-capture`, `journal-install` (225); `echo-heal`,
  `writer-heal-call-echo`, `dedup-rulings`, `lane-door`, `checkpoint-cap`, `forks-entry`, `session-registry`,
  `call-record-read`, `insert-call-record`, `field-check` (327).
- **Windows simulated, across the two units:** with `pidRungReadableOn` made to answer no for every system, on the
  merged tree: `hooks/interrupt`, the shards `journal-capture`, `journal-install`, `journal-session-echo` and
  `journal-forks` are green. So none of u23's new scenarios rests on the process rung. (Round 1's reviewer ran 88
  files and the design tier this way on the branch alone.)
- **One hand mutation:** the record placed above an explicitly named session: RED in three files
  (`session-identity`, `session-told-by-call`, `call-record-read`). The design's mutant "the record over an
  explicit lane" is therefore held, though no row of the unit's file makes it.
- **Six probes of my own**, through the real server and the real drain (the harness of `session-told-by-call`),
  deleted afterwards. Their results are under the unit.
- **Read:** the three rule files, the brief, the design and its attack, both reviews, the hand-over, the whole diff.
- **Not run:** the full suite, the mutation table or any of its rows (I rely on the reviews for every RED: 30 of
  30, and the three re-aimed rows), the three-OS matrix, any client.

## Files both units changed

| File | Merge |
|---|---|
| `CHANGELOG.md` | conflict: both add the first entry under "Unreleased"; keep both |
| `features/DOCKET.md` | conflict: D1810 to D1815, then D1816 to D1821; keep both in id order **with an empty line between D1815's comment and D1816** |
| `features/DESIGN.md` | conflict: both add a dated line at the end; keep both |
| `AGENTS.md`, `ARCHITECTURE.md`, `README.md`, `docs/security.md`, `features/OUT-OF-SCOPE.md` | clean (different paragraphs) |
| `src/persistence/store.ts` | clean (u22 in `computeEchoHeal`; u23 makes `rewriteContentPrefixInTxn` public) |
| `tests/journal/standins.ts` | clean (each adds a stand-in and a row of the header's table) |

No test file and no mutant file is changed by both.

## u22-windows-identity: FIX FIRST

**Built what was ruled.** Where no exact rung tells the session, the call's own record names it, for that call
alone (`resolveCcSessionId`, `callSession`; every tool handler takes its call before any read of the session, and
the import reads through its request). The explicit session, a worker's lane, a ticket's claim and, on Linux and
macOS, the client's process all stay above it. On Windows the server no longer reads its parent's number. Unit 2
(the marker keyed by the client's own process number) and route 5 are not built; `CLAUDE_PID` is set by the test
stand-in alone and read by nothing under `src/`. No migration. Nothing of u23's files is touched. Install is not
changed at all, so no older client can be broken by it; a client that sends no id for its calls gets today's
behaviour plus the two repairs (the heal order, the unread process number).

**The attack's findings, each in the diff:** (1) the session heal runs before the writer heal, the writer heal's
refusal untouched; X1, X2, X6 are tests, X1 a scenario, and the seven files the attack had not run are green; (2) a
wrong `call` session has its writer healed too, and the sign compares sessions; (3) an age bound, 120 s, the records
used included; (4) the eleven tests have call records, none is skipped; (7) D1810 says what `call` means, and the
import is brought under the rule with its no-record case a stated limit. (5) and (6) are not code: see "For the
coordinator".

**Bindings.** Honest, and the provenance of every stand-in's input is said where it is made.

- Recorded (Claude Code 2.1.332, the command-line client, on Linux): every hook payload of the seven scenarios and
  of the wrapper test, replayed through the commands install wires, and every MCP message of the wrapper test and
  every note's request of the scenarios, from the request logs.
- Hand-made, each said in its file's header: the status request (no log holds one: built from a recorded
  PreToolUse of another session), the `supersedes` id, a note's kind made "bookmark"; in the lower tier the records
  (written with the hook's own writer), the markers at chosen ages and the staged echoes; in the forks steps the
  record and the id of every call ("no recording holds a call made in a fork").
- Counts, mine: hollow 0; vacuous 0; half-lit 1 (the scenarios have Windows's markers and not its process tree;
  `session-through-wrappers` lights that half, on Windows only when the matrix runs); narrowed 2 (the age
  scenario's `/clear` is another recorded session's start and its repeated id the test's; the "resumed under its
  older id" scenario stands on the same two recorded sessions as the first scenario and holds nothing that one
  does not); unlit 2 (that Claude Code on Windows sends the id and runs PreToolUse before the call; what the VS
  Code extension calls itself in the handshake); mirror 2 (the forks step's expected source asks the function under
  test; on the `win32` rows of `session-identity` and in the three forks scenarios the test hands the server the
  session it then expects, which shows that the record is used and no longer that a `/branch` or a `/clear` is
  followed); absent 3, the first two of them items 1 and 2 below, the third review 2's note 5.

**What I found by running** (two windows, the call with no record unless said; A is the caller):

| Probe | After A's echo |
|---|---|
| B in worktree `wt`, A in main, B the one recent window | session A, `_writer` `main`, `_writer_src` `echo`, **`_worktree` `wt`, `_branch` `wt`** |
| both in main, B on branch `main`, A on `feature` | session A, **`_branch` `main`** |
| A registered by no hook, B in `wt`, B the one recent window | session A, **`_writer` `main`, `_writer_src` `echo`**, `_worktree` `wt` |
| a record that named B wrongly, A registered by no hook | session A, **`_writer` `main`, `_writer_src` `echo`** |
| one recent window, the record 125 s old | the insert's reply and the status say nothing of the record (as the README says; D1811 says otherwise) |
| a record of a session in a worktree, two windows live | status lists that worktree's lane: right |

The first four are review 2's notes 1 and 2, confirmed. In every one the session is right. What is wrong is what
the row says beside it.

### What must be fixed before the merge

1. **A note moved out of another session keeps that session's checkout and branch.** `healWriterFromEcho` sets
   `_worktree` only where the echo's session has one and never touches `_branch`; until this unit both were the
   row's own session's. The row now says `main` and `wt` at once, and the changelog says such a note "is now
   corrected whole". Fix as review 2 says: where the row was displaced (`displacedSessionOf`), both keys are taken
   from the echo's own registration (removed, then set to what it has). One test for each of the first two probes
   and one mutant row.
2. **A displaced row whose echo names a session no hook registered is stamped `main` as exact.** D376 says an echo
   of a session the registry does not place names no writer, "never read as main's". The return that keeps that
   covers only a row already stamped `unregistered`; a row stamped `self` or `call` under the displaced session
   passes it, and this unit is what makes that path reachable (on the base the writer heal refused the row). Fix
   inside `healWriterFromEcho` and nowhere else: such a row ends "writer unknown" (`_writer_src` `unregistered`, no
   `_writer`), its first stamp kept in `_writer_stamped`, and what it did in its first lane undone as for any
   change of lane. Tests for the third and fourth probes, and a mutant row. **If the fix cannot be kept inside that
   function, do not widen it:** leave the behaviour, state it as a limit in the new `[I]` row (item 4) and in the
   README's "Windows and sessions", and the unit comes back to the gate with that one question.
3. **D1811 promises a reply the build does not give.** `[V]`: past the bound "the call is answered as one with no
   record, and the reply says the record was too old". With one recent session the call is taken as sure and no
   reply says anything (fifth probe). Add "where several sessions are live", as the fix round did for D1810. No
   code.
4. **The builder's own choices stand in rows marked `[V]`.** The batch rule: a behaviour the brief names as ruled
   is `[V]`, "anything you add beyond it is `[I]`". u23 did so (D1817 to D1821); batch 6's gate asked the same of
   u20. The rows' comments name what is the builder's, honestly, but the marks say the owner ruled it. Move these
   out of the `resp` lines of D1810, D1811, D1813 and D1814 into one `[I]` row: the length of the bound (120 s; the
   attack said "a minute or so"); the no-id sign read over the live sessions for a client that names itself
   `claude-code` only; a `/clear` or a branch while the call ran counted as one conversation and no sign; the
   limit on a bookmark filed as sure under the one recent session; the `session_id` that moves with the session and
   the undoing read under the displaced session; the store's session keys dropped from a caller's metadata;
   `caller_record` in the scope of a status and a search. The unit's range is used up: the row takes **D1822**
   unless the coordinator names another. A `[ruled: D1822]` tag in `features/DESIGN.md`, so the lint with the corpus
   gains that row's `[inferred]` mark and nothing else (145 on the branch).
5. **The README's sentence on `/clear` is not always true.** "A `/clear` is not linked to the session before it"
   holds unless Windows gives the start hook's shell a process number that an earlier hook's shell had: the hook
   then finds that hook's marker (the markers are never deleted, and this read has no age limit) and links the
   `/clear` to that earlier session of the same project, as sure. The hand-over says so under "What surprised me"
   and nowhere else. The repair is not this unit's (owner question 1). The sentence is: add that by chance it can
   be linked to an earlier session that is not the one before it, that how often is not measured, and that it is
   not repaired in beta.6 unless the owner rules so. The changelog's "Still so on Windows" gets the same clause.
6. **Changelog, two clauses.** "a call with no such file is a guess while several sessions are live, corrected a
   moment later (a client that sends no id ...)": the bracket lists when a call has no file and reads as if it said
   what is corrected. Say "a note is corrected a moment later, where the hooks capture the call", and move the
   list beside "a call with no such file". And "is now corrected whole" must be true after items 1 and 2, or say
   what is left.

Cheap and plainly right, in the same round: a test and a row for the claim that a failed session heal does not
cost the row its writer (review 2, note 5; make the session heal throw, see the writer healed); the helper that
writes a call's record in `journal-forks.steps.ts` moved into `tests/journal/standins.ts` with a row in its
header's table, since it stands in for the client's PreToolUse hook; D1811 as a plain structural row that
`touches` D1240 and D1810 rather than a second `amends D1240` (the lint's summary now lists D1240 as de-triggered
by it), if the lint stays at its count.

### Merge after the fix, with no gate round, if

- the changes under `src/` are in `healWriterFromEcho` (`src/persistence/writer-heal.ts`) and nowhere else;
- the unit's 30 rows, the three re-aimed rows and the new rows are RED, and `mutation-table-guard` is green;
- the docket lint with the corpus is 145 on the branch: the base's 144 and the new `[I]` row's `[inferred]`;
- green, one file at a time: `session-told-by-call`, `session-identity`, `session-through-wrappers`, `echo-heal`,
  `writer-heal-call-echo`, `dedup-rulings`, `lane-door`, `legs-and-runs`, `checkpoint-cap`, `workflow-runs`,
  `background-subagent`, `forks-entry`, `forks-followups`, `session-registry`, `references`, `row-integrity`,
  `search-aside`, `feature-guards`, `release-notes-words`; the shards `journal-session-echo`, `journal-forks`,
  `journal-orchestration`, `journal-workers`; typecheck, lint, release-scan;
- the hand-over has a second "Fix round" section that answers review 2's five notes and this file's six items.

If item 2 takes its fallback, or any other file under `src/` changes, the unit comes back.

## For the owner

Every question the unit left for you, and those I found it had decided or left unsaid. Each has an example, the
case against, and a recommendation.

1. **On Windows a `/clear` can be linked to the wrong earlier session, by chance.** Not made by this unit, and
   older than it, but the unit's README now says a `/clear` there is simply "not linked".
   *Example:* you work in window A; an hour ago a prompt in window B ran its hook under a shell that Windows
   numbered 8124, and the hook left its marker under that number. You type `/clear` in A, and Windows gives the
   start hook's shell the number 8124 again. The hook reads B's marker, records A's new session as continuing B's,
   hands A's packet B's chapter summary and bookmark, and carries over to A what B's session still holds open
   (its running subagents, D966). A prompt has the
   same fault in a milder form: under a reused number it refreshes the old marker and keeps its session, so a
   session that ended reads as live. Windows gives numbers out again quickly, and a marker is left at every prompt
   and never removed; how often the two meet is not measured.
   *Recommendation:* a small unit of its own before beta.6 is released: on Windows no hook reads the marker under
   its own parent's number (a `/clear` and a `/branch` say they could not tell, as the README already says), and a
   prompt there writes its own session. It needs nothing from the tester. Unit 2 (the real link) still waits for him.
   *The case against:* nobody here can run it on Windows, and the matrix shows only our stand-in's process tree;
   unit 2 will re-key the marker and replace part of this work; and it may be so rare that the tester never meets
   it, in which case a sentence in the README (which the fix round adds) is enough for beta.6.
2. **A bookmark written through a call with no record, from a window quiet for 15 minutes, retires the other
   window's bookmark for good** (the hand-over's first question; D1814's stated limit).
   *Example:* a client that sends no id for its calls. Window A runs one long turn; window B was prompted five
   minutes ago and holds a bookmark. A's agent writes a bookmark. The server sees one recent session, B, takes it as
   sure, and A's bookmark retires B's. A moment later the echo moves A's bookmark to A; B's stays retired.
   *Recommendation:* leave it in beta.6, as the builder says; in a later unit, mark each retirement with the rule
   that made it, so the heal can undo it.
   *The case against:* it is the very fault this unit exists to end (one window's work changing the other's), it is
   silent, and the mark is a metadata key, not a migration. With a client that sends the id it cannot happen.
3. **An import whose call has no usable record names the guessed session as its importer, and nothing corrects it**
   (the hand-over's second question).
   *Example:* two windows; you answer the import's permission prompt after three minutes; the record is too old; the
   imported rows say they were imported by the window prompted last.
   *Recommendation:* in a later unit, record no importer where the session is a guess.
   *The case against:* it changes what an imported row says on every system, and a reader that expects an importer
   on every imported row would find none.
4. **How long a call's record may name the session: 120 seconds.** The bound is yours (the attack's third finding);
   its length is the builder's. The attack said "a minute or so".
   *Example:* on Windows with two windows, a call that waits more than two minutes at a permission prompt is a guess
   again (said in the reply, corrected by the echo).
   *Recommendation:* ratify 120.
   *The case against:* ten minutes would cover a slow answer, and what the bound guards against (a gateway that
   reuses call ids, and a hook that left no new record) has never been seen. But past the bound the call is an
   honest guess, and inside it a wrong answer would be told as sure.
5. **The warning that a client sends no call id looks over every live session only where the client calls itself
   `claude-code`.**
   *Example:* Codex beside a Claude Code window in one project: Codex never sends the id, and without the limit its
   call beside a Claude call in flight would raise a false warning. But if the VS Code extension gives another name,
   the warning stays silent there in exactly the case of two live ids, the tester's.
   *Recommendation:* ratify, and ask the tester what name his client gives (see "For the coordinator").
   *The case against:* a warning limited by a name nobody recorded on the client it matters for.
6. **A `/clear` or a branch made while a call was running is counted as the same conversation, with no warning.**
   *Example:* a note is being written, you type `/branch`; the record names the old id and the echo the branch's;
   no `call-echo` finding is raised.
   *Recommendation:* ratify.
   *The case against:* that warning is the one alarm that records name wrong sessions, and an exemption could hide
   a real mismatch that happens to follow such a link.
7. **A record of any age still names which agent of a known session made the call** (Linux and macOS; D1240 had no
   bound and none was ruled).
   *Example:* a subagent's note waits an hour at a permission prompt; the record still says which subagent wrote it.
   *Recommendation:* ratify.
   *The case against:* a client that reuses call ids would get the agent of an earlier call, until the echo
   corrects it.
8. **Status and search now carry `caller_record`** (why the record did not tell the session), though the status
   reply's shape belongs to a later unit. Review 1 asked for it, since D1810 says "the reply says why".
   *Example:* `scope: { unplaced: "...ambiguous on this machine...", caller_record: "no record of this call's
   caller was found" }`.
   *Recommendation:* keep it; the unit on the reply's shape may move it.
   *The case against:* an agent reading the key sees it move one release later.
9. **The insert tool drops four of the store's own keys from a caller's metadata, saying nothing** (`_cc_session_prev`
   and three more), and **keeps two** (`_cc_session_id`, `_cc_session_src`) where the server knows no session at all.
   *Example:* an agent copies an exported entry's metadata onto a new note. The four are dropped silently, as the
   writer's stamps are. But a copied `_cc_session_src` of `pid`, on a server that knows no session, makes the note
   claim an exact session and keeps its echo from correcting it.
   *Recommendation:* ratify the four; drop the two at the same door in a later unit, after a look at which programs
   without hooks pass them on purpose.
   *The case against:* such a program would lose the session it names this way (it has `session_id` for that), and
   "saying nothing" differs from `source_ignored`, which says.
10. **Seven scenarios are added to `journal-session-echo.feature`**: the design's five word for word, one for the age
    bound and one for the attack's first case. The second title, "a conversation resumed under its older id is told
    from the id its window started with", reads two ways.
    *Recommendation:* accept the seven; reword that title to "... is filed under that id, not the one its window
    started with".
    *The case against:* it is the design's own wording, which you accepted.
11. **The docket.** After the fix round D1810 to D1815 hold what you ruled and the new `[I]` row holds questions 2 and
    4 to 9. *Recommendation:* ratify the `[I]` row in one line once you have answered them.

## What the matrix must show on Windows

The hand-over's four items stand. With what I add:

1. **`tests/session-through-wrappers.test.ts`, the row "as install wrote it (.cmd)". This is the proof.** It needs
   the build compiled and Git Bash or PowerShell on the runner, and takes about 40 hook runs (limit 400 s).
   - Red at the control ("no hook shares its server's parent", "neither is the window's own child"): Windows is not
     as the design says, and the unit's premise is wrong. Stop.
   - Red at "the call-record hook decides nothing" or at the record's file: the wrapper or the shell, not this
     change. It is also the only run of the call-record `.cmd` itself: `tests/hooks/call-record.test.ts` returns
     early on Windows and reads as a pass.
   - Red at a `_cc_session_src` of `call`: the server did not take the record there.
2. `tests/session-identity.test.ts`: the rows "on win32" and "on linux" both pass, on every system.
3. `journal-forks`: the three "a note the agent writes in ..." scenarios, told `call`.
4. `journal-session-echo`: the seven new scenarios. Three places can fail for a reason that is not this change, a
   process number Windows gave out again between two hooks of one scenario: the check that neither window is told
   by process, the candidates' order in "a record left from before a /clear", and the Given "a note filed by a
   guess under the other window's session". If one shows, run it again and write down how often: it is a measure
   of owner question 1.
5. `tests/session-told-by-call.test.ts` passes (it uses the platform knob and should not differ by system).
6. Nothing else that was green on batch 6's matrix is red. On Linux, with the process rung made unreadable, round
   1's reviewer found no other test resting on it, and on the merged tree neither do u23's.
7. **What the matrix cannot show:** that Claude Code on Windows sends the call's id in its request, runs the
   PreToolUse hook to its end before the call, and what the VS Code extension names itself. The recordings are
   Linux's, of the command-line client 2.1.332; the tester's client was 2.1.299. Only his machine can say. The
   changelog may say "tested on Windows through the scripts install writes" when item 1 is green, and nothing about
   Claude Code on Windows until he answers.

## For the coordinator

- **Order and conflicts.** Either order. `CHANGELOG.md`, `features/DESIGN.md` and `features/DOCKET.md` conflict
  with u23; keep both sides, the docket in id order with an empty line between rows. Lint with the corpus on the
  merged head after u22's fix round: 144 on the base, plus u23's five, plus the new `[I]` row: 150.
- **A docket number for the fix round.** The unit's range is used up; this file says D1822. Name another if u23's
  fix round or you have taken it.
- **The fix round's brief is this file's six items** and review 2's five notes (its notes 1, 2, 3 and 5 are items
  1, 2, 3 and the first cheap one here; its note 4 is the changelog's sentence on testing, which stands as true).
- **Owner question 1 is the one I would not let pass unseen.** The design (F12) and the README call the `/clear`
  link on Windows "never found"; by the source it is found wrongly whenever a number repeats (`session-start.ts`, the
  read of the marker under `process.ppid`, with no age limit), and the link then carries the other session's open
  subagents to the new one (`recordClearLink`, D966). If the owner rules the small unit, it works in
  `src/hooks/` (`session-start.ts`, `fork-event.ts`, `fork-quick.ts`, `user-prompt-submit.ts`), which u23 has just
  changed: build it on the merged head.
- **The questions to the tester** must be the attack's corrected ones (its findings 5 and 7): drop the session half
  of question 3; ask for one status and one note made in the project's own directory and for the times of the
  files left in `call-records.d`. Add two: the name his client gives in the MCP handshake (nothing prints it today:
  a debug line or doctor would have to), and whether a `/clear` ever opened with another conversation's chapter
  summary.
- **The full run will change `run-manifest.ndjson`:** seven new scenarios of this unit, beside u23's.
- **Seen by review 2, not by me:** `journal-sidecar`, "the first drain leaves a pane that a schema-blind reader
  accepts", once `database is locked` under load, green alone three times. Not this unit's. I did not run that
  shard.
- **Noise, not a failure:** every test run printed "real-home guard: new entries under the real ~/.treecontext".
  They were debug logs of other live sessions' hooks on this machine, written while the tests ran.
- **Not run on the merged head by anyone:** the full suite, the full mutation table, the three-OS matrix.

---

# Gate: beta.6 build batch 7, unit u23-interrupt

Read on 2026-12-25 by the main session on the strongest model, with no agent. Branch tip `b6/u23-interrupt` e18036b
(three reviews: FIX FIRST, FIX FIRST, MERGEABLE WITH NOTES; note 1 of the third fixed after it). Judged on the merged
trees the coordinator made: `b6/trial-u23` (e42c9f0, on `beta.6/scoping` as of u33) and `b6/trial-batch8` (f4527a8,
which holds it).

| Unit | Verdict | In one line |
|---|---|---|
| u23-interrupt | MERGE | Built as ruled, with every finding of the attack, and held against the 25 turns really ended with Esc on this machine. Nothing must be fixed before the merge. What an unreadable client version gets is answered below: no entry, as built. Eight questions go to the owner, none of which holds the merge. |

No stored byte is lost by this change, nothing is ended or asked by an interrupt, no migration, and nothing private
is in the diff. A developer on a client the build cannot place loses nothing he has today: he gets no new hook.

## What I ran, and what I did not

- **Read:** the brief and the batch's rules, the hand-over with its three fix rounds, reviews 2 and 3 whole, the
  attack on the version-read design (it bears on the question this gate must answer), all of the diff under `src/`,
  `features/` and the changelog. The tests, the mutant file and the documentation pages: by their diff summary and
  the reviews' account only.
- **On `b6/trial-batch8`:** `tests/hooks/interrupt.test.ts`, the shards `journal-capture` and `journal-install`,
  `tests/mutation-table-guard.test.ts`: 186 of 186. So no mutant row of this unit is stale beside u22, u28, u33,
  u24, u25 or u26.
- **The fixture, for private text:** my own search of the three files for names, host, home paths and addresses:
  the home path is the fixtures' substitute (`/home/dev`), the project `/probe/work`. Nothing else.
- **Relied on, not run again:** the full suite on `b6/trial-batch8` (the coordinator's: 5760 passed, 2 failed,
  neither this unit's); typecheck, lint, release-scan and the docket lint on the trial tree (159); the unit's 35
  mutant rows RED (review 3 and the note-1 round, on the branch alone, not on a merged tree); the 25 real turns
  (review 3). No client was driven by anyone, and the built package was never installed for a real client.

## What I looked for and did not find

- **A sentence the journal keeps for good that could be false.** Each of the seven wordings of a call says only
  what the client's mark allows, and the line's "No call was stopped with it." is said only where the closing line
  was read and the message's beginning was in what was read. The safe side is taken everywhere else ("may be
  missing").
- **A row an older server would misfile.** The line goes through the hook's own door; the calls are staged with the
  `no-result` mark the released drain already knows from Codex.
- **A call counted as its own event.** The staged rows carry `captured_from`, which every echo gate skips; a result
  that lands later resolves the entry and does not make a second call.
- **A lane written wrongly.** `mainAgentLaneOf` is `landHeldEvent`'s code moved, not changed. A ticket-door worker's
  lane has no test (review 1 ran it by hand): the unit's one absent binding, accepted as said.
- **Install changing a developer's file where it should not.** The entry is judged once per run by one version; a
  file that holds the entry keeps it when the version cannot be read; a second install leaves the file byte for
  byte (the scenario's six rows).

## The question this gate was asked: an unreadable client version

**As built, and that is what merges: no entry is written, one that is there stays, and install and doctor say so.**

- What it costs: a developer with the editor extension alone and no `claude` on PATH never gets the hook. He is
  where he is today, and is told.
- What the other answer costs: a terminal client that is there, did not answer in time and is older than 2.1.335
  warns at every start. Only that client: the warning is a terminal's (the reference, read by the attack on the
  version-read design), and where no `claude` answers there is most often no terminal client at all.
- So "write it" would likely help more developers than it harms. I still do not take it in this unit: the built
  answer is the one D304 already has for the idle-compaction key, it cannot make anything worse than beta.5, and
  the version-read design answers the case with evidence (a session of the client at or above the floor is proof
  that it has the event) where both plain answers guess. **The owner's ruling on that design decides this for the
  release.** If he declines the design, this comes back to him as a plain choice between the two.

## Notes for the merge and after (none blocks)

1. **Install and doctor say "Claude Code 2.1.299 has no such event"** of the `claude` on PATH, which need not be
   the client in use (the tester's case). The words should name the command on PATH. It is item 3 of the
   version-read brief as the attack drafted it; if that unit is not built, it is a few words here.
2. **The mutant rows were RED on the branch alone.** The full mutation table before the release covers the merged
   tree; nothing in the merge touched a file the rows mutate except by clean merges.
3. **Recordings asked for** (hand-over, owner item 5): an Esc in a parallel batch and a call declined at its prompt
   are the two that would turn a model into a recording. Both look drivable with the tmux driver. One Stop in the
   editor extension's panel is the third (the attack's note 13): that the extension sends the event at all is the
   reference's word.
4. **Order:** u23 first, then u30 and u35, as the state file has it.

## For the owner

Each with what is built, the case against, and the gate's recommendation. The recommendations are this gate's own;
none was put to a second reader.

1. **Where the client's version cannot be read, no hook for interrupts.** Above. *Recommendation:* accept as built;
   rule on the version-read design.
2. **The `claude` on PATH may not be the client in use** (hand-over 8; the tester: 2.1.299 on PATH, 2.1.357 in the
   editor). Install then writes no entry for a client that has the event. *Recommendation:* the version-read
   design, in its smaller form. *The case against:* 120 lines and a reading of the client's session files, for
   developers who do not update the command.
3. **D1817 to D1821 are the builder's rows** and need your word. With them: D400's trigger still names a call the
   developer interrupts, and only you can amend it. *Recommendation:* ratify the five; amend D400's trigger to say
   that an interrupted call sends no failure event on Claude Code.
4. **Seven wordings for a stopped call where the brief named three** (D1818). *Example:* a `Write` declined at its
   prompt reads "marks this call "user-rejected" and does not say whether it had started". *Recommendation:* accept;
   each says only what the client's mark allows. *The case against:* more words to keep true as the client changes
   its marks.
5. **The partial reply is in the transcript and is not kept.** The line says it is missing. *Recommendation:* leave
   it out of beta.6, as the fence now says. *The case against:* the hook already reads that part of the file.
6. **A Codex interrupt warns in doctor for good** (its line is a capture-gap row; not this unit's). *Recommendation:*
   a later unit gives Codex's line the kind built here.
7. **An Esc between the package's upgrade and the first server start of the new build** is kept as a capture-gap
   entry, which doctor counts from then on. *Recommendation:* accept; the changelog says it.
8. **Going back to an older package leaves the entry in the settings**, and that build's dispatcher exits 0 on a
   hook it does not know. *Recommendation:* accept; the changelog says to run this build's uninstall first.
9. **The scenarios:** five added (four in `journal-capture.feature`, one outline of six rows in
   `journal-install.feature`), the fence entry, one paragraph of `DESIGN.md`. *Recommendation:* accept as written.

## For the coordinator

- Merge `b6/trial-u23`'s resolution as it stands (both sides of the three text conflicts, the docket in id order).
- The full run changes `run-manifest.ndjson`: five scenarios, eleven rows.
- Not run on a merged head by anyone: this unit's mutant rows, the three-OS matrix, any client.
