/**
 * Whole-feature WIP rulings.
 *
 * A scenario-scoped wip entry is ordinary debt: some of a feature is bound,
 * some is not, and the ratchet keeps it honest. A *whole-feature* entry is a
 * different animal — it means an entire surface of the product has a charter
 * that has never executed. 0.0.9-beta shipped exactly that: journal-install
 * was added and released in the same commit with all thirteen of its
 * scenarios unbound, so five field-reported defects walked past a suite that
 * had prose describing every one of them.
 *
 * The register was not dishonest then; it said plainly "awaiting the binding
 * wave". What was missing was any requirement to *decide* about that before
 * cutting a release. So a whole-feature entry now costs a written ruling
 * here, and the release gate (scripts/release-gate.ts) refuses to pack while
 * one exists unless the release explicitly names it as acceptable.
 */

export interface WholeFeatureWipRuling {
  /** Feature file stem, e.g. 'journal-policy'. */
  feature: string
  /** Why the whole surface is unbound, and what would end it. */
  reason: string
  /** ISO date the ruling was made or last reaffirmed. */
  ruledOn: string
  /**
   * The scenarios still unbound once part of the surface has bound. Present,
   * the runner holds open exactly these (scenario-scoped precision, so the
   * bound part keeps the full ratchet); absent, the whole feature is open.
   * Either way the ruling stands, and the release gate refuses on it, until
   * its own reason's leaving condition holds: binding some scenarios of a
   * surface is not the decision the gate asks for.
   */
  scenarios?: string[]
}

export const WHOLE_FEATURE_WIP: WholeFeatureWipRuling[] = [
  // The beta.3 subagent cut (interview 2026-10-29 to 2026-10-31, rulings
  // D279–D323): three surfaces scoped before their build, by design — the
  // feature files are the contract the build is measured against. Each
  // leaves the register when its scenarios bind. The release gate must
  // name any still here as acceptable for `0.1.0-beta.3`.
  // journal-legs left this register on 2026-11-01 (unit 5) by its own
  // leaving condition: the send-back, the recovery leg and the key lookup
  // bind against real hook subprocesses (unit 4), and the checkpoint cap's
  // four scenarios bind too (unit 5), so every legs scenario runs through
  // the real SubagentStart, SubagentStop, SessionStart and PostToolUse hooks.
  // journal-workers left this register on 2026-11-01 (unit 4) by its own
  // leaving condition: the `claude -p` child binds through its hooks (its
  // registration as a worker, the first-moment row through its
  // session-start hook, the send-back once across both doors). Its one
  // unbound row, the Antigravity parent of the parent outline, is a
  // scenario-scoped wip entry in wip-list.ts: no hook adapter exists
  // for Antigravity, a charter question for the owner.
  // journal-runs left this register on 2026-11-01 (unit 6) by its own
  // leaving condition: the run export forms (the skeleton by default, the
  // whole form behind the secrets acknowledgement, first moments whole with
  // the reply's one line, D300, D318) and the leg that ran on another
  // machine coming back into the run by the handoff, its claim believed and
  // flagged (D310, D343), bind against the store file, so every journal-runs
  // scenario runs through the real doors its text names. (The register's own
  // guard allows a bound feature's ruling only with scenarios still open.)
  // The hackathon re-cut (interview 2026-10-05 to 2026-10-07, rulings
  // D145–D202): four surfaces scoped before their build, by design — the
  // feature files are the contract the build is measured against. Each
  // leaves the register when its scenarios bind: the beta.1 set on
  // 2026-10-12 and the beta.2 set by 2026-10-16 (D197). The release gate
  // must name any still here as acceptable for `0.1.0-beta.1`.
  // journal-reorientation left the register 2026-10-08 — bound at the
  // beta.1 build, and its one beta.2 scenario (references, D186) bound
  // with the reverse index in chunk 5.
  // journal-orchestration left this register 2026-10-08 when references
  // bound (D186); as of 2026-10-08 its remaining scenarios (the subagent
  // summary and trail, scoped search, worktree self, self registration,
  // and the two lane scenarios on server-stamped writers, D169/D190) are
  // bound too, and wip-list.ts carries none of them as wip.
  // journal-handoff left this register at the beta.1 build (2026-10-08):
  // the import rule is bound (marked and counted, store-wide identity,
  // claims as data, the packet's handoff line); as of 2026-10-08 the
  // file-bound handoff is bound as well (D170, D172, D177, D199).
  // journal-clients left this register at the beta.1 build (2026-10-08):
  // the matrix, the copying client's tools-only install and the teammate
  // on another agent are bound; as of 2026-10-08 doctor per client is
  // bound as well (D161, D208). The beta.2 set was built on 2026-10-08
  // and ships in `0.1.0-beta.1` (D253).
  // Empty, and worth keeping that way. journal-policy was the last entry and
  // was paid off rather than waived on 2026-08-03, the first time this gate
  // was exercised: binding it took one optional parameter on mcpOver plus a
  // subprocess check that a read_only server really does refuse to ingest —
  // a clause whose gate lives in startServer, where no in-process spin would
  // ever have reached it.
  // The beta.5 workflow cut (interview 2026-11-15 to 2026-11-18, rulings
  // D479–D617): four surfaces scoped before their build, by design — the
  // feature files are the contract the build is measured against. Each
  // leaves the register when its scenarios bind. The release gate must
  // name any still here as acceptable for `0.1.0-beta.5`.
  // journal-workflows (ruled 2026-11-18): scoped before its build (D487 and
  // the rulings beside it): a dynamic workflow as one run, a lane for each
  // subagent, its outcomes and its summary; it left when its scenarios bound
  // from payloads recorded from a real workflow run (D577, D612).
  // Unit 1 (the run and its lanes) bound D517, and the D527 outline's one
  // row a recording holds (2 outer, 3 inner: workflow-nested.ndjson); the
  // outline stays listed for its four other rows, whose Given matches no
  // definition. Unit 1's other scenarios stay unbound for want of a
  // recording (D634), each named in the unit's report: no recording holds
  // a workflow at their sizes (D487/D521, D513, D514, D488, the D487
  // scenario of 3 subagents and a main agent at work), two workflows at
  // once (D525, D526), a subagent in a worktree (D651), a subagent or
  // main agent reading src/auth.ts (D509, D510), or a subagent writing a
  // note (D511, D537, D512); and the D527 grouping scenario's second
  // launch, which no event tells apart, has no recording of its own (the
  // one nested recording replayed again would be the same run, its run
  // id the same). Units 2 to 4 own the rest.
  // Unit 2 (a subagent's ending) bound D523/D611's run-file scenario
  // (workflow-stall-restarts.ndjson and its run files). Its other
  // scenarios stay unbound for want of a recording (D634), each named in
  // the unit's report: no hook event carries a subagent's remark before
  // its structured reply, and the recorded reply's field and text are not
  // the scenario's (D492, D493); no workflow subagent of 4 calls or with
  // a chapter (D483, D484); the recorded in-workflow turn limit is a
  // named type, no lane of the run, and no 3-subagent workflow with one
  // ending unstopped is recorded (D494/D635 outline, D495, the D494
  // failure scenario); no failure naming no subagent (D647) or for a
  // service error (D607); no row of the D536 outline at its sizes, and
  // the D536 Given of a developer's stop with a stop event is contradicted
  // by every recorded stop (no stop event is sent); no resume after a
  // failure or a summary, nor of a workflow subagent, and the recorded
  // resume makes 1 call, not 3 (D607/D608, D608, D609); the recorded
  // retries end "a0".."a9", never "no issues found" (D523 outline); the
  // recorded turn-limited Agent-tool subagent made 1 call, not 6, and no
  // recording holds a briefed builder leg (D328's three). (Of 2.1.327; the
  // 2.1.328 agent-tool-turn-limit-6 makes 6, and binds D328's first.)
  // Unit 2b (the 2.1.328 recordings, D664; the join of D669) bound D488
  // (workflow-3-subagents-2-calls) and D647 (a composed session: that
  // workflow, the Agent-tool "explorer" of agent-tool-turn-limit-6, and
  // main-turn-refused's failure of the main agent's own turn). Still
  // unbound, each named in the unit's report: every Then reading "the
  // line the journal emits beside the workflow's result" waited for the
  // unit that builds that line (unit 11, below); the
  // D487 scenario's main agent makes 3 calls, not 5; D651's "as extra
  // detail ... ran in a temporary worktree" is not built (the replay also
  // puts every event in the world's project); D608's first scenario resumes a
  // workflow subagent, which 2.1.328 refuses; D608's latest-ending
  // scenario says "found 5 callers" where the recording says "found 3
  // callers" (held for the owner); D609 makes 1 call after the resume,
  // not 3; D512's notes were inserted into the probe's own store, so a
  // replay carries only an older build's echo; D328's first scenario
  // needs a store an earlier build wrote "cut" into, which no recording
  // or fixture holds; the D494 outline, D495, D523's outline, D536's
  // stalled/developer-stopped scenario, D483, D484, D509, D511 as unit 2
  // left them. What D488 does not drive: its recording is one workflow
  // whose lanes all join at their start, so a lane whose run is not yet
  // known (agentStampOf's waiting branch: its own writer, no run) is not
  // reached by it; no recording fits its Given with waiting lanes (two-
  // workflows-at-once's "wf-a" subagents make 1 call each, not 2;
  // workflow-named-agent-type's are 2 of a named type). Pinned below the
  // charter by tests/workflow-placement.test.ts (two workflows at once:
  // every row of a waiting lane names its own writer and no run).
  // Unit 11 (the line beside the result) bound the D487 outline's rows
  // 1|1 and 3|2 (workflow-1-subagent-1-call, workflow-3-subagents-2-calls)
  // and the D536 outline's row 1|0|0 (workflow-1-subagent-1-call); each
  // outline stays listed for its other rows, whose Given matches no
  // definition (D487's 0|2: no workflow that starts no subagent; D536's
  // 1|1|2 and 0|0|1: no recording of those sizes). Defined but held: the
  // D513 outline's row 1|1 binds its first Then (the line's count); its two
  // reads, reworded to the next drain (D1490), bound in fx18-workflows. D525's row 3|2 and D526 bound every
  // Then (two-workflows-at-once); unit 13, the read of a run, bound the
  // one reading each subagent of "A" as "not yet ended", the word the
  // owner ruled on 2026-11-19 for a subagent with no stop event at the
  // read. D526 left this register; D525's outline stays for its row 1|2
  // (workflow "A" of 1 subagent: no recording).

  // Unit 3 (what a subagent is told at its start) bound D593's outline at
  // its two sizes (workflow-1-subagent-1-call, workflow-3-subagents-2-
  // calls). Still unbound, each named in the unit's report: D485's no-brief
  // scenario (no recording ends with "no issues found", and "reviewer" and
  // a default subagent are never in one recording), D593's briefed scenario
  // (no recording holds a workflow subagent of a "builder" type), D594 (its
  // Given has each subagent told at its start; every recording was made
  // while no line was said) and D533 (no recording holds subagents of 3
  // calls given the scenario's prompts). Pinned below the charter by
  // tests/workflow-start.test.ts.
  // The charter edit of D693 (2026-11-20) reworded to the recordings the
  // literals named above where the meaning holds: D487's main agent makes
  // 3 calls and its subagents end "done1", "done2" and "done3"
  // (workflow-main-agent-works-alongside); D494's failure scenario is a
  // workflow of 8 (workflow-subagent-endings); D608's latest ending is
  // "found 3 callers" (agent-tool-resumed-after-summary); D609's resumed
  // subagent makes 1 call (agent-tool-resumed-subagent); D485's reviewer
  // ends "r1" and D593's briefed subagent is a "reviewer"
  // (workflow-named-agent-type). Each stays listed: no step reads it yet.
  // Unit 4 (row integrity under load) bound D653 (workflow-3-subagents-
  // 2-calls, the hook's clock set at each event's receipt). Still
  // unbound: the D560 outline (no recording has a main agent of 10 calls
  // beside subagents of 5, nor one subagent's calls received in one
  // instant: each call has its own event, received on its own; the
  // nearest, workflow-main-agent-works-alongside, has 3 and 2), and the
  // D560 and D561 scenarios at 64 subagents (D665: an extreme size, best
  // effort, no recording). The charter pass of D693 (2026-11-20) reworded
  // the D560 outline's 10 and 5 calls to workflow-main-agent-works-
  // alongside's 3 and 2: its row 3|4|2 is that recording; "in the same
  // instant" is kept, the instant being the moment the hook receives an
  // event (D653), which the binding sets as unit 4's does; its row 1|2|1
  // has no recording (one subagent beside a main agent at work). Pinned below the charter by
  // tests/row-integrity.test.ts: the census of every recorded call's
  // writer, lane, run and moment in both drain modes, the hooks of agents
  // side by side held at a barrier, and every 2.1.328 session at once.
  // Unit fx8-bind-workflows (2026-11-27) bound seven scenarios from the
  // recordings that held them: D487's lane (workflow-main-agent-works-
  // alongside), D494's failure scenario (workflow-subagent-endings),
  // D608's latest ending and D609 (agent-tool-resumed-after-summary,
  // agent-tool-resumed-subagent), D485's no-brief scenario (workflow-3-
  // subagents-2-calls beside workflow-named-agent-type, composed), D593's
  // briefed scenario (workflow-named-agent-type, the brief and checkpoints
  // through the library) and D560's row 3|4|2 (the alongside recording,
  // its events received at moments the binding sets). D560's outline stays
  // listed for its row 1|2|1 (one subagent beside a main agent at work:
  // no recording).
  // Unit fx9-bind-workflows (2026-11-27), from the 25 sessions a script typed
  // (D1223, tests/fixtures/claude-code-hooks/2.1.332): bound D487/D521's
  // 0-subagent row (r1), D509's rows 2 and 3 (r2), D525's row 1|2 and its
  // identical-call scenario (r5, r6), D527's rows 0|1 and 1|0 (r7), D483 and
  // D484 (r9), D495 (r11), D536's rows 0|0|1 and 1|1|2 (r12), D607/D608's
  // failure then resume (r13), D560's row 1|2|1 (r14), D328's live leg
  // (r-legs), and the D608 Given now asserts the lane reads live after the
  // resume. Still listed, each reported: D511 and D537 (r3, r4: the insert
  // replies and twin rows need the server-driven replay; not yet bound);
  // D651 (a subagent in a temporary worktree) left this list in unit
  // fx10-read: the lane read gives `ran_in`, and the binding replays each
  // event's recorded cwd (workflow-subagent-in-worktree, 2.1.328).
  // D527's grouping scenario was held on a product gap (nothing in src/
  // read a run file's phase) and left this list in unit fx10-read, built
  // and bound from r8 (journal-workflows-fx9-held.steps.ts, registered);
  // D494's outline (r10: the client's turn-limited subagent's transcript ends
  // with its tool result, never an assistant message, and the subagent that
  // "ended before any call" tried one the client refused); D328's cut-never
  // scenario (needs a beta.4 store), its next-session-start scenario and
  // D594 (no recording).
  // Unit fx16-bind (2026-11-28) bound D608's first scenario, the Agent-tool
  // half (agent-tool-resumed-after-summary, 2.1.328). Unit fx17-workflows
  // (2026-11-28) bound the five it left or was sent: D494's outline (the
  // lane of the refused subagent holds the one refused command, D1400/D401;
  // r10), D607 (workflow-subagent-endings, 2.1.327, 8 subagents, and the
  // refused explorer of r13-refused-explorer), workflows:468 (D594, 3
  // subagents, skip-orientation), D492 (headless-two-replies) and D536's
  // stalled scenario (stalled-and-no-summary).
  // Unit fx18-workflows (2026-11-28, the owner's rulings 1 and 5 of the
  // held rows) bound D513's two scenarios and D514's, reworded to what is
  // built (D1490: rows at the next drain of a server open on the store,
  // else at the next start, nothing lost, each at its event's moment;
  // workflow-1-subagent-1-call, workflow-identical-notes), and D485's
  // briefed scenario, reworded to D326 (D1491, D1492: sent back once once
  // its key is its own; workflow-named-agent-type).
  // D802 (read list 2, B2 and B4 reworded to the fixed build, D512 and
  // D796's import case bound from workflow-identical-notes; the D511 and
  // D537 outlines bound by fx10 from r3 and r4, 2.1.332): nothing of
  // D802 is held now.
  // journal-workflows left this register on 2026-11-28 (fx18-workflows):
  // its last held scenario, D328's never-called-cut, bound from
  // agent-tool-turn-limit-6 (2.1.328, 6 calls), a worker of this build ended
  // by a signal, and a store the published 0.1.0-beta.4 wrote with its
  // briefed legs recorded as cut (tests/fixtures/installs/0.1.0-beta.4/cut-legs).
  // journal-workflow-briefs (ruled 2026-11-19): scoped before its build (D499,
  // D500, D502, D505, D507 and the rulings beside them): briefs, checkpoints
  // and workers inside a workflow; it left when its scenarios bound.
  // Unit 17 bound the briefs' own scenarios: D502's refusal, D503, D532's
  // stored brief and its three readers, D534's outline and its custom
  // type, D505's two lifetime scenarios and its readers outline. Left open,
  // each with why: D534's `general-purpose` scenario and D505's unrelated
  // launch outline and D506 need the line beside a workflow's result for a
  // brief's subagents (the result-line work of unit 11, whose subagents of a
  // briefed type no recording holds beyond "reviewer"), and the first has
  // no recording of a workflow starting a `general-purpose` subagent; the
  // D499, D500 and D549 scenarios and the workers' scenarios (D507, D508,
  // D530, D531, D633) are other units'.
  // The charter pass of D693 for units 16 and 18 (2026-11-20) reworded
  // one row: the D500/D499 outline's row of 1 reviewer and 0 default
  // subagents reads 2 and 0, the size of workflow-named-agent-type
  // (2.1.328); the brief and the checkpoint in effect are the journal's
  // own state, written through the library.
  // Unit 16 (2026-11-21) bound, from workflow-reviewers-under-a-brief
  // (2.1.330: a brief, a launch of 2 reviewers and 2 default subagents,
  // then a launch of 1 reviewer), D500's routes to a reviewer's and a
  // default subagent's lane and the outline's rows of 2|0 and 2|2. Left
  // open, each with why: D499's brief's run naming each leg's launch says
  // "a reviewer leg ... that ran in a first workflow launch" and "the
  // first leg ... and the second leg", one leg a launch, where the
  // recording's first launch ran 2 reviewer legs (its unit 16 fix round,
  // the owner to reword it to the legs of each launch or record one);
  // D499's registration, D500's default subagents and the outline's rows
  // of 1 reviewer and 2 default subagents (1|2|3|3, 1|2|3|1, 1|2|3|64)
  // name a launch of 1 reviewer beside 2 default subagents, which no
  // recording holds (the recorded launch has 2 reviewers); D500's next
  // number and D549's outline have the reviewer write its checkpoint
  // under the key "login-form", and the recorded reviewers wrote theirs
  // under the run "wrev" and the key "review", so no replay of them
  // reaches "login-form"; D549's 64 reviewers are an extreme size (D665)
  // and no recording holds a reviewer that stops before it writes its
  // checkpoint. Still waiting on a recording: a workflow starting a
  // `general-purpose` subagent.
  // Unit 18 (2026-11-21) bound five of the workers' scenarios from the
  // 2.1.330 recordings of workflow subagents starting `treecontext run`
  // workers (D508's /clear, D530's detached worker, D531's outline and
  // its ticket-alone scenario, D633's once). Left open, each because no
  // recording holds its size and D664 has a size built from a recording,
  // never a recorded payload repeated: D507's tree scenario and its
  // outline's rows of 3 default subagents (the recordings hold 1 or 2
  // subagents, every one of which starts a worker); D530's chain outline
  // at depth 3 (the recording of a worker starting a worker is depth 2);
  // D530/D633's two workers still going under one subagent after the
  // result (the detached recording has one). The build behind them is
  // tried on the recorded sizes in tests/worker-starts.test.ts.
  // Read list 3, answered 2026-11-21 (D803): the chain outline became a
  // plain scenario at depth 2 and the outlived scenario two of one worker
  // each (D808), bound from workflow-worker-starts-a-worker and
  // workflow-detached-worker-alive-at-result, so they left this list.
  // The recordings the owner made for D811 (2b, 1g and 1h, 2.1.330)
  // bound D499's legs of each launch, the D500/D499 outline's rows of 1
  // reviewer beside 2 default subagents (1|2|3|3, 1|2|3|1, 1|2|3|64),
  // D507's tree scenario and its count-line outline (3|1, 1|1, 3|2).
  // Then D499's registration, its When at the subagents' stops (D812),
  // D500's next number and its default subagents, and D549's outline
  // bound from 2b, each recorded reviewer's treecontext_insert made
  // through this build's server at its recorded moment (D802's bridge).
  // The D505 outline bound whole by fx13-text-reading (2026-11-28, D1327):
  // 1 reviewer among 3 (the first launch of recording 2b) and 2 among 2
  // (its third launch).
  // journal-workflow-briefs left this register on 2026-11-28 (fx18-workflows):
  // its last held scenario, D549's 64 reviewers each sent back once, was
  // struck by the owner's ruling (D1491, D1493: D326 stands, and 64 is an
  // extreme size, D665).
  // The fork charter (2026-11-21): a session the client starts with the
  // source "fork" (/branch, /fork, --fork-session, a move to the
  // background), linked by evidence. Ruled by the owner: D860, D862, D878
  // (D861 the boundary) and, as he accepted them, D864, D866, D868, D872;
  // decided under his delegation (D878): D885-D895 and D898, restating
  // D863, D865, D867, D869, D870, D871; fenced: D874, D875, D896, D897,
  // D899. His answers are recorded in docs/review/beta5-read-list-4.md.
  // Scoped before its build, by design. Each scenario names in a comment
  // the 2.1.330 recording it rests on and the replay mode it needs (the
  // per-session client stand-in is new work of the unit), or says it rests
  // on none and which recording would bind it; rec5d, rec5e and rec5f
  // (4b7b433) bind a branch's exit (D863), a /clear in a branch (D891) and
  // a copy's turn and its claude stop (D865, D866).
  // The fork unit (2026-11-21) bound the scenarios its recordings and its
  // test-made pieces hold (journal-forks.steps.ts names each piece): install
  // and the doctor (D895); the branch (D885, D886, D864) and what it is told
  // (D889); the copy, by its transcript (D887, D866), told at its start, its
  // transcript read later or naming several sessions, killed; no sign
  // (D868); a move to the background (D862); an old install's late link
  // (D888); the count line (D890); attribution (D893); a /clear in a copy
  // (D892); a /resume of the original (D894); strays (D872). Still held,
  // each with why:
  //  - a /branch of a session that continues a /clear: no recording holds
  //    a /clear then a /branch, and the feature says the two recordings that
  //    hold each are not joined;
  //  - a copy's turn while the original's workflow runs: row 2 (naming no
  //    task) binds from rec5e; row 1 (naming the original's workflow) has
  //    no recording: on 2.1.330 a copy's list names none of the original's
  //    work (rec5e), so it stays unbound;
  //  - a copy that ends while the original's workflow runs: row 1 (claude
  //    stop) binds from rec5e and row 3 (killed) with the copy's client
  //    ended by the test; row 2 (an exit typed in the copy) had no recording
  //    then, and is bound since from a copy made with --fork-session
  //    (fork-session-copy-exit-while-workflow-running, 2.1.332; D1328);
  // journal-forks left this register on 2026-11-28 (fx13-text-reading): the
  // last scenario, a copy's turn while the original's workflow runs, had
  // one row no recording holds (a list naming the original's workflow); the
  // owner dropped it (D1329, item 2b.9) and the row naming no task is bound.
  // journal-workflow-reading left this register on 2026-11-28 (fx18-reading):
  // its last two scenarios bound (a briefed leg's pointer beside its return,
  // D369 as D1454 and D1456 ratify it; the breadcrumbs and the count line,
  // D590, from r-search-4), so every scenario of the feature runs.
  // journal-workflow-continuity left this register on 2026-11-29
  // (fx19-words): its last held row, the D540 outline's "is noticed gone"
  // (held past beta.5 under D1305 and D1464), was struck by the owner's
  // ruling (D1580, D1581: a run opened in a session the journal never
  // registered reads "not yet known" unless that session's end reaches the
  // journal or this store's own records later name the opener); its "ends"
  // row is a plain scenario now, bound, so every scenario of the feature runs.
]

/** The runner's wip entries for every ruling: the feature's stem while
 *  the whole surface is open, its still-unbound scenarios once part of it
 *  has bound. */
export const wholeFeatureWip = (): Array<string | { feature: string; scenarios: string[] }> =>
  WHOLE_FEATURE_WIP.map(r => (r.scenarios ? { feature: r.feature, scenarios: r.scenarios } : r.feature))
