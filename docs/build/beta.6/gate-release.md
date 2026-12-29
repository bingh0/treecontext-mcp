# Gate: the release of 0.1.0-beta.6

Read on 2026-12-27 by the main session on the strongest model. The owner's word for this release: it goes out as
merged, without the ranking re-balance (S5 leads beta.7), with what is known listed, and no review round cut.

## What was run on the way to this head

| Step | Result |
|---|---|
| The whole mutation table (`mutation-table-release.md`) | 1898 rows, all RED, on d535db4e |
| The version, the changelog's heading and "Known in this build" | 0.1.0-beta.6; the release gate, the release scan, typecheck and lint clean |
| The whole suite at the version's bump | 4 failed, one cause: a rule of two steps files refused a scenario that names `0.1.0-beta.5` once the package read beta.6. The rule now accepts an earlier beta of the line; the feature files were not touched |
| Mutants of the files changed since the table | one SURVIVOR: the bump had switched off the check that the upgrade notes name every migration. Repaired; then 177 of 177 RED |
| "Going back" in the README | rewritten to the owner's model (D1931 `[V]`, amends D575), after an attack that ran the published beta.5 against a store this build had opened |
| The outside review (another vendor's model, read-only) | eight claims; each reproduced from source by a second agent before anything was fixed |

## Unit r1-outside-review-fixes

Branch `b6/r1-outside-review-fixes`, built on Opus, reviewed on Opus FIX FIRST (one finding, four notes), fixed by a
third agent. Brief: `release/r1-outside-review-fixes.md`; hand-over and review beside this file.

| Item | Verdict | In one line |
|---|---|---|
| A, a refused rename on Windows | MERGE | No file of the developer's is removed before its replacement is in place, on any system; on Windows a refused rename is tried again for about 0.6 s, then thrown with the old file as it was (`src/server/rename-over.ts`, D1932 `[I]`, amends D1858) |
| B, a worker's lane searched as the reply says | MERGE | A `session_id` filter that names a registered worker's lane is read by the lane's column (D1933 `[I]`, amends D1928); every other filter as before |
| C, a call stopped with Esc | MERGE | The line that says so ends the preview, so a hit shows it and its words find the entry, whatever the input's length |
| D, a worktree's name where it is printed | MERGE | Cleaned as a branch's is |
| E, a session marker's temporary file | MERGE | Removed where its rename is refused |

- **Read:** the three results, the hand-over's "For the owner" and "After the review", and the source of A, B and C
  whole (`rename-over.ts`, `FlatStore.workerLaneNamed` and its use, `withResultLine`). **Not read:** `ccr-pane.ts`,
  the tests.
- **The review's finding:** on one path of `ccr wire --force` the new claim "never neither file" was untrue (run
  through the real CLI: the operator's text was in no file). Fixed: the unreadable configuration is copied aside
  before anything is written.
- **What the review ran:** A with the rename refused once, always and on the second try, for a settings file, an
  instruction file and Codex's hooks file; B through the real ticket door (4 of 4 and 3 of 3 entries found, 1 of 5 and
  0 of 4 before), the recorded pages passing with the fixture untouched; C for inputs of 499 to 9000 characters; D
  with real worktrees; E.
- **Merged** in the trial worktree with no conflict (head a31b5f42). Typecheck, lint, release scan and release gate
  clean. **The whole suite: 357 files passed and 1 skipped (it runs only when asked), 6261 tests passed and 6 skipped,
  0 failed**, in 761 s. **Mutants of the unit's files and of every file a target depends on: 683 of 683 RED.**
- **History.** The brief's first commit held a home path (the coordinator's mistake: that one commit was not
  scanned). It was on no remote. The commit was rewritten and the unit's branch replayed onto it; the unpushed history
  holds no such path. Hashes named in the hand-over and the review from before the replay are therefore gone.
- **Not run by anyone:** Windows and macOS. Every Windows statement of item A rests on a forced platform; the Windows
  lane of the matrix is its first real run. What only that lane can show: whether a file a client or a scanner holds
  is released within the wait, and how a copy of a held file behaves.

## The smoke test of the packed build

`smoke-release.md`, on fd18b35b: no failure, no journal lost or damaged. The README's "Going back" was followed word for
word, both ways, after a clean stop and after a killed server; the step that destroyed a journal on 2026-12-25 passes.
Two of its sentences were made exact afterwards (what a bare `stores sweep` does; a folder with no `-v54` copy that this
build never opened). One thing it saw is listed as known and not fixed: a handoff file can hold the full path of a
worker's project folder (`_cwd`).

## The matrix

Six runs on six heads. **The last, 52360009956 on cad1ea6d (the head the package was built from), is green on all nine jobs**, its
Windows and macOS tests at the second attempt. Before unit r3 one test failed on Linux under Node 24.16.0 in three
runs of five, the size test below; r3 fixed the product's fault behind it. Every other fix the matrix forced is in tests.

| Run | Head | Linux, Node lts | Linux, Node 24.16.0 | Windows | macOS |
|---|---|---|---|---|---|
| 52144025882 | fd18b35b | green | green | **12 failed**, one cause | cancelled at the failure |
| 52161129055, first attempt | 6cfd8a17 | green | **1 failed** | **1 failed** | cancelled at the failure |
| 52161129055, failed jobs again | 6cfd8a17 | | green | green | **1 failed** (6225 passed) |
| 52197438223 | f46ad49d | green | green | green | **green**, at the third attempt (no runner was assigned at the first two) |
| 52237448936 | 8f75623f | green | **1 failed** | **2 failed** | green; its package job too, for the first time |
| 52259335863 | 27794d84 | green | **1 failed** | green | green |
| 52360009956, first attempt | cad1ea6d, with r3 | green | **green** | **1 failed** | no runner assigned to its tests; its package job green |
| 52360009956, those two jobs again | cad1ea6d | | | green | green |

- **Windows, twelve tests** (`tests/hooks/subagent-compaction.test.ts`, one scenario of the orchestration shard): git
  on Windows spells a checkout's top with forward slashes, and the tests compared it with the system's spelling. They
  belong to units merged since the last matrix (u36, u41) and had never run on Windows. The helper that reads a
  session's place now gives the top in the system's spelling (6cfd8a17). On the next run the assertions behind that
  comparison ran on Windows for the first time, and passed.
- **Windows, one test** (`tests/server/install-state.test.ts`, eight processes by twenty updates): one process gave up
  after the 10 seconds install's record waits for its lock. The flake record's row 9, the product's limit, open for the
  owner. Green on the next two runs.
- **Linux on Node 24.16.0, one test** (`tests/row-integrity.test.ts`, "best effort at size", D665): rows of workflow
  subagents with no run, and in one recording six naming the other of two runs. Reproduced here: Node 24 held to two
  cores fails 3 of 3; with all cores, or under Node 26, it passes 9 of 9; **at the tag `v0.1.0-beta.5` under the same
  squeeze it fails 2 of 2 the same way.** Not of this release; six more drains do not mend it; not diagnosed. The flake
  record's row 13, and item 19f of the beta.7 list: the wrong-run case is against D669. Green on the next two runs.
- **macOS, one test** (`tests/search-page-differential.test.ts`): 76 of 1437 recorded searches differed, every one an
  adaptive search with the same page. The recording rounds a hit's score for two machines' arithmetic and did not round
  the adaptive decision's `confidence`, a quotient of those scores. Rounded, and recorded again (f46ad49d): no page
  changed; 115 records' hashes changed, every one an adaptive search; the 40 mutant rows aimed at that test all RED.
- **macOS on f46ad49d.** Its test job was cancelled twice after fifteen minutes with "The job was not acquired by
  Runner of type hosted even after multiple attempts" (GitHub's note: capacity constraints on its macOS arm64
  runners), then ran and passed. **So every test job is green on f46ad49d, on all three systems.** Its package job
  (build, pack and install the tarball on macOS) got no runner in four attempts and has not run on this head; it passed
  on 6cfd8a17, and no packaged file changed since (only tests and a recording). The tag's own matrix runs it again.

## The documentation

Asked by the owner before the release ("is all documentation up to date"), and from now a step of every release
(`docs/release-checklist.md`, step 4).

- **An audit by an agent that wrote none of the changes** read every document, by reader, against the eight units
  merged since the last audit and against the source: 25 statements wrong, 12 things built or known and said nowhere
  their reader would look, 10 stale and harmless. All 25 are corrected (one in other words than the audit's, where a
  second agent found the audit's own text too strong); 9 of the 12 are added, one goes to the beta.7 list (19h), two
  the audit advised leaving. What agents are told (the handshake, the skill, every tool's and parameter's description)
  was read whole and found true, the ranking numbers equal to the code's; every relative link resolves.
- **Two corrections are in the owner's documents**, for him to see: `features/DESIGN.md` no longer says an access log
  exists (it is ruled in, not built, deferred by the fence), and says of a search's reply what D1925 made it;
  `features/USER-NEEDS.md` marks N18 as covered by the orchestration scenarios. N19, N22 and N38 are untouched.
- **The README's first screen is in the owner's voice** (the opening, the requirements, the install section), every
  fact as before; the rest keeps its voice until beta.7 (item 48 of the list).
- **The install instructions were run by an agent**, as most users will have one run them: the README's commands as
  written, no terminal, a throw-away home, the built package. With a client present every command ended without an
  error, none waited for input, and doctor's row used the words the README names. The README now has a section for
  the agent itself: what to do when a write is refused, when no client is found, what to report, and that the session
  which ran the install has no tools until the next one. Not shown by the rig: a client refusing its agent's write,
  the install from the registry, the new session.

- **Windows, two scenarios in a throw-away install home** (run 52237448936): the home could not be renamed (`EBUSY`,
  which the step's retry loop threw at once, since it retried `EPERM` alone) and could not be removed at a scenario's
  end (`EPERM`; the assertions had passed, and the error did not name the holder). The step now retries the three
  names Windows gives a held folder, and the teardown says what is left and which processes run. Flake record, row 14.
  Green on the next run.
- **The size test on Node 24.16.0 is not noise.** It failed in runs 2, 4 and 5 and passed in 1 and 3; no other job has
  failed it. The test was not changed, skipped or re-run until it passed. **Diagnosed** by a second agent, with one
  session's events in order and a lock placed by hand: a workflow's launch can be lost between its hook's two writes
  (the hook's 7 seconds run out while it loads the journal's code, and a lock held at that instant fails the second
  write, which is then dropped as a gap and not kept beside the store). Its subagents are then under no run, or, where
  the session has a second workflow open, under the other one, which D669 says never happens. It is a fault of the
  product, present at the tag `v0.1.0-beta.5`. The test's rig is what triggers it in CI: it runs the hooks from
  source, five times slower under Node 24 than the built package, with which the test passes on Node 24 on one core.
  By load alone a user needs 60 to 100 hooks at once on a core. Two fixes were tried and not built (the beta.7 list,
  19f); one needs the owner's word, since it changes a decision a test pins. **Whether to release with that job red,
  or to fix first, is the owner's.**

## Unit r3-launch-kept

The owner's word on the one red job (2026-12-28): "fix first A". Branch `b6/r3-launch-kept`, built on Opus, reviewed
on Opus MERGEABLE WITH NOTES, fixed by a third agent; the fix round then had a review of its own, because one of its
commits went past what the first reviewer had tried: MERGE AS IT IS. Brief: `release/r3-launch-kept.md`; hand-over
and first review beside this file.

| Item | Verdict | In one line |
|---|---|---|
| A, a refused launch | MERGE | A workflow's launch that an outage refuses after its call's row landed waits beside the store and is replayed, where it was dropped with a gap (D1934 `[V]`, amends D1010) |
| B, a stop that contradicts | MERGE | A subagent whose own stop names another run than the one it was joined to by counting goes back to "run not yet known", and its launch, recorded late, places it (D669) |
| C, the size test's rig | MERGE | It runs the built package, as users do; with C taken out the test still passes with A and B, so C hides nothing |
| D, the record | MERGE | The changelog, the flake record's row 13 (closed), item 19f of the beta.7 list, `AGENTS.md` |

- **Read:** the three results, both reviews, the hand-over's two "For the owner" sections, and the changed lines of
  `src/workflow-runs.ts` (`placeAtStop`, `placeLanesAwaitingLaunch`) and `src/hooks/post-tool-door.ts`. **Not read:**
  the tests.
- **The fault, before and after, by the first reviewer:** a lock of 9 seconds from a separate process, begun just
  after the launch's own row is staged. On the base: 3 of 5 lanes in the wrong run and one gap (line 4), 2 of 5
  (line 7). On the head: 5 of 5 right, no gap. Held too: a lock that outlasts the hook, both launches refused, a
  launch delivered again, a replay failing five times (set aside once, one gap, no loop), a `/clear` while it waits.
- **The size test under what failed in CI** (Node 24 held to two cores): 3 of 3 failed before; 3 of 3 pass with A and
  B alone (7 to 12 launches refused each run, all kept, no gap); 3 of 3 pass with C too (none refused).
- **Merged** in the trial worktree with no conflict (head 11901230). Typecheck, lint, release scan and release gate
  clean. **The whole suite: 357 files passed and 1 skipped (it runs only when asked), 6279 tests passed and 6 skipped,
  0 failed**, in 784 s. **Mutants of the unit's files and of every file a target depends on: 924 of 924 RED.**
- **Left for beta.7** (the list, 19i to 19n): the words said while a launch waits speak of an upgrade; a launch lost
  for good while a second workflow is open leaves its subagents counted in that workflow's "run not yet known" for
  good; a subagent resumed while it waits; a report handed back after such a stop; a candidates column that is not
  JSON; a test's title that says more than it checks; and a workflow's RESULT, which can be lost at its hook's second
  write as the launch could.
- **Not run by anyone:** Windows, macOS, a launch made by a subagent. The matrix on this head is the proof for the
  job that failed.

- **With r3, the job that failed is green** (run 52360009956): Linux under Node 24.16.0 passed, the size test with it.
  On Windows one other test failed in its cleanup, its assertions passed: closing the store took 14 seconds against a
  limit of 10 (flake record, row 15: the limit is the test's, the close is the database's own). macOS's test job got
  no runner. Both jobs were run again, and both
  passed; the slow close did not recur.

## The package

`npm run pack:beta` on cad1ea6d, after r3: the release gate and scan clean; **the whole suite 357 files passed and 1
skipped, 6279 tests passed and 6 skipped, 0 failed**; the build; `treecontext-mcp-0.1.0-beta.6.tgz`, 453 files, 5.4 MB
unpacked, npm's shasum `ce002456d9d79160800b3cedce01da7aa449e08e`, sha256
`79d0aa73eca1d91c00921baeaaa3362c27ac9a19ce5adfbd3413fc01f1be7f72`; the install smoke passes. The two packages
before it (of f46ad49d and of e1986b00) are replaced: the README changed, then r3 changed the product's code.

## The smoke tests on real machines

2026-12-28, the packed tarball (sha256 `79d0aa73...`) installed by the owner on two Linux machines, under the live
Claude Code. No failure on either.

- **The development machine.** The installed files are those of the tarball. The project's store went from schema 54 to
  56 with all 22,483 entries of the copy made before it present, `quick_check` ok, no new capture gap. A workflow of two
  subagents: the run opened and closed, both lanes placed at their start and ended with a summary, each note stamped
  with its own subagent. A `/clear`: the old session ended with the reason "clear", the new one linked to it, the
  packet's bookmark and its counts true against the store. The capture census of the cleared session: 33 of 33 calls
  stored, 0 lost.
- **The second machine.** 16 checks, reported by the agent there: a subagent, the ticket door with a real `claude -p`,
  Esc, retention, and the migration of a store of 21,986 entries among them.
- **Not exercised live on this build:** a compaction, real Codex CLI and Antigravity CLI sessions, r3's kept launch (no
  store refused a write), going back on these machines.

## The last check before the release

2026-12-28. One agent was told to break the recommendation to release; a second, on the strongest model, judged what it
left open.

- **The twelve breaches of the beta.7 list's section 1 are all in `0.1.0-beta.5` already**, none is worse here, and each
  is in the changelog. Ten were run on both builds, one at the classifier alone, one read.
- **Going back and coming forward** were run on this package, on two stores, as the README says it.
- **One thing beta.5 did better:** the report of a workflow's subagent, a briefed subagent or a `treecontext run` worker
  was searched at a note's weight and is now at prose's (D1824), so it can fall off the first page. It was in the
  judge's page and in gate 13 before the owner ruled to ship without the re-balance; the changelog did not say it, and
  now does. The changelog is not in the package, so the package stands.
- **npm's `latest`** moves to this build once the registry's copy is verified: a store this build has opened cannot be
  opened by beta.5, which is what a bare install would otherwise fetch.
- **The full difference between beta.5 and this build was not read again** by either.

## Released

2026-12-29 UTC, on the owner's word.

- **GitHub.** Pull request 23; `main` fast-forwarded to 86cb1304 (documents only after cad1ea6d); the tag
  `v0.1.0-beta.6` on it; the prerelease with the changelog's section as its notes. The pull request's lint, package and
  both Linux test jobs were green. GitHub's code scan failed it on five alerts, read one by one and dismissed on the
  owner's word: three short names made with SHA-1, their lines unchanged from beta.5, and two lines in tests. Row 49b
  of the beta.7 list replaces the SHA-1.
- **npm.** Published by the owner. npm answered 202 and took some minutes to serve it. The registry's file is byte for
  byte the tested tarball; `treecontext-mcp@beta` installed from the registry into an empty home: install and doctor
  exit 0, no failure. The owner then moved `latest`: both tags are at 0.1.0-beta.6.
- **The tag's own matrix**, run 52431011219 on 86cb1304: all nine jobs green at the first attempt, on the three systems.
  The run of the push to `main` is green too.

## Left as it is, and where it is written

| What | Where |
|---|---|
| A `worker-...` session is not found by its id | "Known in this build" in the changelog; row 19c of the beta.7 list |
| The interrupted turn's reader on a transcript shape never recorded; a rewrite a locked store refuses | beta.7 list, section 2 |
| A link whose target stays held is replaced by a plain file, with a warning (D1440) | D1932's note; row 19d |
| A worker brought by a merge with no registration is still searched by metadata alone | row 19e; a sentence of the changelog |
| A developer's redirection or variable on treecontext's own hook line is dropped at a reinstall (D1854) | for the owner, below |

## For the owner

1. **Should install say so when it replaces a line of its own that the developer edited** (a log redirection, a
   variable)? Today it says `[updated]`. D1854 calls the line treecontext's. *The builder recommends* saying it, as
   install does for an edited script, in beta.7. Not attacked.
2. **D1932 and D1933** are `[I]`: the builder's, his to ratify. D1931 is his own. **D1934** is `[V]` on his "fix first A"; its wording of what option A is, is the drafter's.
3. **The thirteen items of "Known in this build"** and the rest of `docs/beta7-list-2026-12-27.md` ship as they are.

4. **A workflow's result can be lost as its launch could** (the run then stays open, with a gap). *The builder recommends* making it wait beside the store too, in beta.7. Not attacked.

**The docket.** `[V]`: D1930 (what `0.1` promises), D1931 (going back), D1934 (a refused launch waits). `[I]`: D1932, D1933.
