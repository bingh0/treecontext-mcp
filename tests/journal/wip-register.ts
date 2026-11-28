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
  {
    feature: 'journal-workflows',
    reason: 'Scoped before its build (D487 and the rulings beside it): a dynamic workflow as one run, a lane for each subagent, its outcomes and its summary. Leaves when its scenarios bind from payloads recorded from a real workflow run (D577, D612).',
    ruledOn: '2026-11-18',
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
    // recording holds a briefed builder leg (D328's three).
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
    // D513 outline's row 1|1 binds its first Then (the line's count) and
    // leaves the two reading the run "before the next hook event" unbound:
    // the subagent's captured call waits in staging for the server's drain
    // when the line is emitted, so the journal has not caught up by then
    // (D513's own promise, not built). D525's row 3|2 and D526 bound every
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
    // half (agent-tool-resumed-after-summary, 2.1.328). Still listed:
    //  - D494's outline: r10 (2.1.332) holds both rows (workflowsFx16HeldDefiner,
    //    unregistered: every step but one runs and passes), and the one step is
    //    held on a PRODUCT-OR-SCENARIO point for the owner: the client's
    //    PostToolBatch of the refused subagent carries the command it refused,
    //    and the build stores it as a tool call row, so "a2"'s lane is not
    //    empty ("its lane holds 1 tool call") where the scenario says it holds
    //    no row;
    //  - D607: the scenario says a workflow of 3, and no recording holds a
    //    workflow of 3 with one subagent refused (r12: 1 and 4; workflow-
    //    subagent-endings, 2.1.327: 8), and the Agent-tool explorer refused is
    //    rec-b6-r13's first way, not ingested; both for the owner to word;
    //  - D492: no recording of a workflow of 2, "a1" a remark then a structured
    //    reply, "a2" a plain final message (headless-remark-reply holds "a1" alone).
    scenarios: [
      // D802 (read list 2, B2 and B4 reworded to the fixed build, D512 and
      // D796's import case bound from workflow-identical-notes; the D511 and
      // D537 outlines bound by fx10 from r3 and r4, 2.1.332): nothing of
      // D802 is held now.
      "when the result of 1 subagent of 1 tool call arrives, its line counts the whole run",
      "a headless session that exits as soon as its workflow finishes leaves nothing waiting outside the journal",
      "no row of a headless run appears only when a later session starts",
      "a structured reply or a plain final message is the subagent's summary, found through the run",
      "a turn-limited subagent of <calls> tool calls and one that ended before any call are settled when the workflow finishes, none left running",
      "a stalled subagent and one that stopped leaving no summary read as one of the three outcomes by the same test",
      "the client's failure event settles a subagent at once as ended without a stop event",
      "an Agent-tool subagent whose stop event never comes is settled when the client's events show it over, never called cut",
      "a briefed workflow subagent is asked at its start for a summary of its own and sent back once without it",
      "no workflow subagent told to skip the orientation routine spends its first tool calls on it",
    ],
  },
  {
    feature: 'journal-workflow-continuity',
    reason: 'Scoped before its build (D489, D519, D610, D541, D564, D570 and the rulings beside them): a workflow run across a /clear, an exit, a stop, a relaunch, a /restart, an upgrade and an outage. Leaves when its scenarios bind.',
    ruledOn: '2026-11-18',
    // Unit 0c bound install's wiring of the session-end and failure events
    // and doctor's row for an install from before them (D519, D607); every
    // other scenario is still unbound. Unit 10 bound the field check's
    // rows a recording can hold (a workflow's result with no subagent start
    // or stop event: the recorded session replayed without those events):
    // the first row of the D570 outline, D571, the journal going on
    // recording, and the doctor adding nothing else. Still held open: the
    // outline's other two rows (a payload that lost a field: no recording
    // holds one), the packet scenario (the briefs section that gives way
    // is the packet unit's), the either-reading (no recording holds a
    // result carrying no reply), and the doctor's listing (stopped with its session waits on the continuity
    // units). The upgrade's window scenario (D706, D695), added as the
    // interviewer's draft for the owner's read, has no steps yet: it would
    // bind from workflow-3-subagents-2-calls (2.1.328) through the harness
    // of tests/upgrade-window.test.ts.
    // Unit 7 bound "<asker> asking through the tools to close a running
    // workflow's run is refused and nothing changes" (D542, D641: both rows,
    // from main-agent-works-alongside cut at its subagents' work; the call
    // does not tell the store which agent made it, so the subagent row binds
    // the refusal and not the asker), and the two D543 scenarios of a run
    // whose result never arrives (it stays open reading when the journal last
    // heard from it, from main-agent-works-alongside; it reads stopped before
    // finishing once the client's list drops its workflow, from
    // workflow-stopped-by-tool).
    // Unit fx8-bind-continuity (2026-11-27) bound, from the recordings that
    // existed: D610's stop by the main agent (workflow-stopped-by-tool), the
    // /clear row "goes on running" (terminal-clear-stop-restart step A), D632's
    // two workflows of one name and the relaunch listed under its new task id
    // (two-workflows-one-name-one-stopped, workflow-stopped-and-relaunched),
    // D543's refusal through the library and the tools, D706's upgrade window
    // (workflow-3-subagents-2-calls through a schema-37 store), and D648's 40
    // sessions (tests/fixtures/installs/0.1.0-beta.4/sessions-40, a store the
    // published beta.4 wrote). Held on a PRODUCT DEFECT, the scenario right and
    // the build not, each with its held step written as the ruling says it
    // (workflowContinuityFx8HeldDefiner, tests/journal/steps/
    // journal-workflow-continuity-fx8.steps.ts) and left unregistered. Unit
    // fx9-fix (2026-11-27) built two of them and registered their held steps
    // unchanged: D524's moment of each launch (the run read's launched_at;
    // rows 3|2|1 and the finished run relaunched, now bound) and D616's
    // settling of the earlier launch's unfinished subagents at the relaunch
    // (rows 3|1|2 and 3|0|3, now bound). Still held:
    //  - (D603, D604, D789 against D373: built and bound by unit fx13-clear,
    //    2026-11-28: a /restart, a resume under the same id with no end before
    //    it, is handed no re-orientation, D789; every other resume keeps its
    //    lines, D908.)
    // Unit fx9-bind-continuity (2026-11-27, D1223: sessions typed by a script
    // are recordings, 2.1.332) bound: D650's compaction while a workflow runs
    // (compact-during-workflow), D610's workflow stopped in the session a /clear
    // started (clear-then-stop), D540's run that has ended and is relaunched
    // (stop-turn-relaunch); and tightened D648's read to the scenario's words.
    // Held, each with what the recording shows:
    //  - D570's "may be either" (workflow-zero-subagents): the client's own
    //    notice carries <agent_count>0</agent_count>, so the journal CAN tell a
    //    workflow that started no subagents from a broken client, and says
    //    nothing (the doctor reads "none ... no finding of the check"); the
    //    scenario's condition (a result the journal cannot tell) does not arise
    //    with this client, for the owner;
    //  - (D637's Agent-tool subagent at a /clear: re-ruled by D1261, built and
    //    bound by unit fx13-clear, 2026-11-28, from agent-alone-across-clear,
    //    2.1.332: left not yet ended, carried, ends in its one lane;)
    //  - D542's run a brief names (main-agent-closes-run-under-brief): the
    //    echo the client sent names the node the RECORDED store wrote; the
    //    store under test answers the same call with a node of its own, so the
    //    recorded echo cannot resolve the pending closer; for the owner;
    //  - D616's 3 unfinished (workflow-relaunched-twice-none-replayed): the
    //    same product defect as the 2 unfinished (the earlier launch's
    //    subagents read "not yet ended" after the relaunch), its held step in
    //    workflowContinuityFx9HeldDefiner;
    //  - "another machine": the recording was not made ("logout" was, on
    //    2026-11-27: logout-with-workflow, 2.1.332, bound by unit
    //    fx10-reword-continuity).
    // Still held open:
    //  - "<run> is still closed by hand through the tools": rows 1 and 2
    //    run bound in the charter (a listed outline's rows whose steps all
    //    match run; only a row with an unmatched step waits), but row 3, a
    //    main agent closing the run a brief names while a workflow's
    //    reviewers work, is named closer "the main agent" by the Then, and
    //    the store holds that closer pending until the call's echo arrives
    //    (two live subagents make the stamp ambiguous). What would bind it:
    //    a recording of a main agent's own treecontext_insert of a run-close
    //    while workflow subagents run, with its PostToolUse echo.
    //  - the command-line outline: no command of the CLI closes a run, so
    //    there is no surface to ask (the refusal sits in the store's insert,
    //    which any command would take).
    //  - "a workflow's run left open is settled when its session <ending>"
    //    (bound, both rows, since unit 11): NOTE for the release: the
    //    refusal's sentence (D641) says a workflow's run ends "... or when
    //    its session ends"; that promise is this outline, which holds.
    // The charter pass of D693 for units 5 to 9 (2026-11-20) reworded one
    // literal: the D528 kill outline's row 1|0|1 reads 3|0|3, the size of
    // session-killed-with-workflow-running (2.1.328: 3 subagents working,
    // the process killed with no end event, the next session started in
    // the same checkout). Scenarios a recording backs as written: D637's
    // end with the reason "clear", D519's /clear that stops no workflow and
    // D610's /clear outline row "goes on running" (step A of
    // terminal-clear-stop-restart, 2.1.327); D519's headless "other" end
    // (any 2.1.328 workflow recording); D610's stop by the main agent and
    // D543's run unlisted with no result (workflow-stopped-by-tool,
    // 2.1.327); D632 (two-workflows-one-name-one-stopped, "audit-sweep");
    // the relaunch under a new task id and D616's row 3|1|2
    // (workflow-stopped-and-relaunched, 2.1.327); D524's row 3|2|1
    // (workflow-relaunch-2-replayed-1-ran); D603's same-id row (the resume
    // of terminal-clear-stop-restart); D540's endings rows for a result, a
    // kill and an unlisting; D543's left-open run noticed gone and D528's
    // two killed rows (session-killed-with-workflow-running); D706
    // (workflow-3-subagents-2-calls). Unit 11 (2026-11-21) bound D520 and
    // the exit rows of D540 and D543 over terminal-exit-with-workflow-running
    // (2.1.330), and left the D519 exit outline, D489 (both) and D490 held
    // because a sentence of each says more than the 2.1.330 recordings of
    // an exit, a /clear and two /clears show (the notes below).
    // Waiting on a new recording: an Agent-tool subagent live across a /clear (D637), a
    // workflow stopped after a /clear (D610), a stop from the client's view
    // (D610), a stop then a turn's end then a relaunch (D540), SessionEnd
    // "resume" and "logout" (D649), /compact during a workflow (D650), two
    // sessions open in one checkout (D528). For the owner: D603's and
    // D604's new-id rows (2.1.328 keeps the id at /restart), D524's rows
    // 3|3|0 and 3|0|3 and D616's 1|0|1 (the recordings relaunch a finished
    // run, or relaunch twice), D610's result after a stop (a stopped
    // workflow sends no result).
    // Unit 9 (2026-11-20) bound the outage and room scenarios a recording
    // backs, the condition made by the test (a write lock another process
    // holds, a waiting ledger that cannot be written, a sweep's budget):
    // D564's gap in s2's lane and D565 (workflow-3-subagents-2-calls), D587's
    // four kinds, D588's two rows (workflow-3-subagents-2-calls), D592
    // (workflow-1-subagent-1-call). Rows bound inside outlines still held
    // here: D564's 1|1|0, D579's and D645's row of 1 subagent
    // (workflow-1-subagent-1-call); their rows at 64 and 1000 subagents are
    // the extreme sizes of D665, listed and not bound. D563's two scenarios
    // name 5000 captured calls, a size no recording holds (D665).
    // Unit 5 (2026-11-20) built the settling at a session's end and at the
    // next start's notice (src/session-ends.ts) and bound, from the
    // recordings: D637's end with the reason "clear" and D519's /clear that
    // stops no workflow (step A of terminal-clear-stop-restart, 2.1.327);
    // D519's headless "other" end after the result
    // (workflow-3-subagents-2-calls, 2.1.328, read through the export
    // tool's new `session`). Rows bound inside outlines still held here:
    // the D528 kill outline's 3|0|3 and the D543 outline's "is noticed gone
    // at the next session's start" (session-killed-with-workflow-running,
    // 2.1.328, the killed client a stand-in process that exits after its
    // start). Unit 5's fixes bound D528's session still running in another
    // terminal (the same recording, S1's client a stand-in that stays
    // alive). Still held, each with what would unblock it:
    // (Read list 3, approved 2026-11-21 (D803 to D807), took the D528
    // outline's row 3|1|2, the D519 exit outline, D489's outline and two
    // /clears and D490 out of this list: D489's 3|0|3 row and D490 bind from
    // step A of terminal-clear-stop-restart (2.1.327), its 3|1|2 row from
    // terminal-clear-with-subagents-running and its two /clears from
    // terminal-two-clears-with-subagents-running (2.1.330), each reworded
    // to what a lane holds when a call open at the /clear is captured at
    // its return; the exit is a plain scenario at 3|1|2 over
    // terminal-exit-with-workflow-running, its working subagents holding no
    // row; the kill row 3|1|2 reads that recording cut before its end
    // event, as D543's kill row does.)
    //  - D637's Agent-tool subagent live across a /clear; D649's outline
    //    is wholly bound ("resume" from terminal-branch-with-subagents-running,
    //    2.1.330, cut at the end of the session /branch left; "logout" from
    //    logout-with-workflow, 2.1.332);
    //    D650 (/compact while a workflow runs); D528's session of another
    //    machine (the read says "cannot
    //    be checked from here", unit-tested only); D648 (a store of 40
    //    sessions written before beta.5): no recording holds any of them;
    //  - D652: the packet and the doctor already leave an imported run out
    //    (no launch row arrives by import), but no read shows an imported
    //    workflow run "as the exporter left it": the run's export carries no
    //    workflow lanes' registrations, so the importing store's read has no
    //    lanes to show. What would unblock it: a run export that carries its
    //    workflow lanes and a read of imported lanes, marked as imported.
    // Unit 8 (2026-11-20) bound who opened and closed a run (D515, D516,
    // D540's four states, D541's pass, its doctor count, D548's first
    // session and its store with none), the older stores recorded by the
    // published 0.1.0-beta.4 itself (tests/fixtures/installs/0.1.0-beta.4/
    // make-unnamed-runs-stores.mjs). Rows bound inside outlines still held
    // here: the "never identified" outline's row "ends"; the endings
    // outline's rows for a result (workflow-3-subagents-2-calls), a kill
    // (session-killed-with-workflow-running) and an unlisting
    // (workflow-stopped-by-tool). Still held, each with what would unblock it:
    //  - the "never identified" row "is noticed gone": a session the journal
    //    never identified has no registration, so no client process is on
    //    record for a later start to find gone; it would need the server to
    //    record its client's process on the row it could not place;
    //  - "named when evidence turns up later": nothing ties an imported
    //    run row from another store to this store's unidentified row (the
    //    run's name alone is not evidence of who wrote this row); needs a
    //    ruling on what an import may correct, and a recorded store pair;
    //  - the relaunch of a run reading "stopped before finishing": no
    //    recording holds a stop, a list that drops it, then a relaunch
    //    (workflow-stopped-and-relaunched relaunches before any list drops
    //    it; workflow-relaunch-of-finished-run relaunches a finished run);
    //  - D558's two scenarios: the pass over lanes is not built; it needs an
    //    older store holding workflow lanes with structured replies, which
    //    the generator above could record by replaying a 2.1.327 workflow
    //    through 0.1.0-beta.4's hooks, and a reading of which reply the
    //    records tie to one subagent (0.1.0-beta.4 journaled every subagent
    //    of a type under one writer). Row 349|5 is an extreme size (D665).
    // Unit fx13-text-continuity (2026-11-28, the owner's rulings D1300 to
    // D1308, tests/journal/steps/journal-workflow-continuity-fx13.steps.ts and
    // the fx8, close and main steps it touches). Bound: a workflow stopped by
    // the developer (terminal-clear-stop-restart step B), the stop by the main
    // agent and the relaunch of 2 replayed and 1 run again (the old outlines'
    // plain scenarios), D542's third row (main-agent-closes-run-under-brief,
    // 2.1.332, the D802 bridge), and the field check's second and third rows,
    // the packet that carries a new finding once (D1301:
    // `recordedSessionWithout` takes the launch's run id or the default
    // subagents' type out of workflow-3-subagents-2-calls; the control is the
    // recording replayed whole in "the doctor adds nothing else for
    // workflows"). Still held, each with its reason:
    //  - (fx14-place, D1371: "a relaunch with 0 replayed reads as launched
    //    three times" binds whole from workflow-relaunched-twice-none-replayed:
    //    no "Resume:" sentence and the client's agent_count meeting the 3 new
    //    starts read as none replayed; it left this list);
    //  - "a run whose session <ending> without being identified" (D540,
    //    D1305) row "is noticed gone": held past beta.5 by the owner; a run
    //    whose session vanished with no hook firing reads "not yet known"
    //    (CHANGELOG, "Not in this build yet");
    //  - "a run \"never identified\" is named when evidence turns up later"
    //    (D639, D1306): held past beta.5 with D639's sentence unchanged,
    //    decided when the recording of a session registered on another
    //    machine exists;
    //  - the two D563 scenarios (sizes made small by D1300, 6 captured tool
    //    calls and room for 2): text only; a journal behind with its
    //    summaries waiting needs the waiting ledger's harness, and D513's
    //    "caught up when the result arrives" is not built (CHANGELOG), so the
    //    first would read "not built";
    //  - the two D558 scenarios (the row of 349 dropped by D1303): the pass
    //    over lanes is not built;
    //  - the doctor's section listing a run open, a run stopped with its
    //    session, a run with a gap and the finding of the run id: it composes
    //    four recordings in one store; left whole, below.
    scenarios: [
      "a session registered on another machine is left as it is and a reader is told it cannot be checked from here",
      "an imported workflow run that was open when exported is kept as left and left out of the lists of runs still open",
      "a run whose session <ending> without being identified reads \"never identified\", with why",
      "a run \"never identified\" is named when evidence turns up later",
      "of <tied> lanes with a tied reply and <untied> without one, the tied are given the reply as their summary",
      "a lane whose reply the records do not tie to its subagent is left without a summary",
      "a journal that is behind has the subagents' summaries in the store when the result line is put together and drops no captured tool call",
      "on a disk with no room left the notes agents chose to write are what remain",
      // The D564, D579 and D645 outlines became plain scenarios at their row
      // of 1 (D694, D732, 2026-11-20), the row unit 9 bound over
      // workflow-1-subagent-1-call; wholly bound now, they left this list.
      // The D572 outline left this list in unit fx10-read (2026-11-27): a
      // lane read gives each subagent's label, its client status word, its
      // prompt and the saved workflow that started it, and the run's status
      // word, each "unknown" where its run file cannot be read; bound with
      // the committed file left out of the replay.
      // The D574 doctor-section scenario left this list in unit fx17-misc
      // (2026-11-28): four recordings replayed into one store (the exit, the
      // outage with a gap, the launch result with no run id, the open run).
    ],
  },
  {
    feature: 'journal-workflow-briefs',
    reason: 'Scoped before its build (D499, D500, D502, D505, D507 and the rulings beside them): briefs, checkpoints and workers inside a workflow. Leaves when its scenarios bind.',
    ruledOn: '2026-11-19',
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
    // Held:
    //  - D549's 64 reviewers each sent back once: an extreme size (D665),
    //    and whether a reviewer of an inferred key is sent back at all is
    //    deferred to after the release (D810, against D326).
    scenarios: [
      "many workflow reviewers sent back once each leave all their checkpoints in effect for the lookup",
    ],
  },
  {
    feature: 'journal-workflow-reading',
    reason: 'Scoped before its build (D496, D491, D522, D551, D556, D567 and the rulings beside them): the line beside a result, the packet, a read of a run, searches and exports. Leaves when its scenarios bind.',
    ruledOn: '2026-11-18',
    // Unit 11 (the line beside a workflow's result) bound D497's two
    // scenarios and D496's after a /clear, from workflow-3-subagents-2-calls
    // (2.1.328) and terminal-clear-stop-restart's step A (2.1.327). Still
    // unbound among the line's scenarios, each named in the unit's report:
    // the D496 outline's Given has the client's result read "3 findings:
    // CSRF token mismatch in login.ts", which no recording's result reads
    // (row 3|2|1 also has no recording of its size); D498's runs of 64 and
    // 68 subagents (no recording holds them; the 68 is a relaunch of 64);
    // D498's times of opening, /clear and result (14:02, 14:30, 15:10) are
    // not the recording's; D498's outage and unreadable journal have no
    // recording, and the outage span (D564) is not built; the D630 cap
    // outline's rows are at 1000 subagents (extreme sizes, best effort),
    // and its 400 row was unreachable (the shortest such line is 615
    // characters), so it reads 620 since D695; D369's briefed reviewer and builder legs have no
    // recording. Pinned below the charter by tests/workflow-result-line.test.ts
    // (the composer) and tests/workflow-result-line-hook.test.ts (each
    // state, from recordings).
    // Unit 13 (the read of a run) bound the D522 outline's row 1|0|1|0|0
    // and the D573 outline's row 1|1, both from workflow-1-subagent-1-call
    // (2.1.328); each outline stays listed for its other rows (the D522
    // row of 3 subagents, 1 worker and a brief of another run; the D573
    // rows of 64 and 1000). Unbound, each named in the unit's report: the
    // small-run scenario (a run of 3 with 2 summaries and 1 without a stop:
    // no recording; the names and the summary text are not the recorded
    // ones), the run too large to list (1000 subagents), and the one on what
    // the journal saw of a subagent (no recording leaves a gap in a lane).
    // Pinned below the charter by tests/workflow-run-read.test.ts.
    // Unit 15 (the handoff and the export) built D567, D586, D589 and D591
    // and binds none of their scenarios, each Given naming what no recording
    // holds: the tester's summary "12 tests pass, CSRF fails" and the
    // chapter summary's words (D567 outline), a workflow subagent's
    // structured reply or final message (D567, D568, D589: no recording of
    // a workflow ends in one), the prompt "review login.ts for CSRF" (D591),
    // a briefed subagent of 3 across 2 runs, and a brief naming the run
    // "login-rework" with a checkpoint written by a subagent (D479). Pinned
    // below the charter by tests/workflow-handoff.test.ts, from recordings.
    // Unit 12 (the packet's section on open runs and the give-way order,
    // src/packet-runs.ts, placeRuns in src/checkpoints.ts) binds none of the
    // charter's scenarios, each named in the unit's report: every one of
    // them states a size or a word no recording holds (64, 20, 30, 400 and
    // 1000 subagents, six stuck runs, "paused", "waiting", 15:42, the
    // agent-a09 names, a run completed late, which is not built since the
    // outage span D564 is not). Pinned below the charter by
    // tests/packet-runs.test.ts, from the recorded step A of
    // terminal-clear-stop-restart (a run of 3 open across a /clear).
    // fx13-text-reading (2026-11-28, the owner's answers in D1325-D1338):
    // bound, so out of the list: the every-subagent-ended scenario (its
    // "label unknown" half dropped, D1332), a relaunch's line (workflow-
    // relaunch-2-replayed-1-ran), the line of a run with a reviewer under a
    // brief, a default and a limited subagent (r-mix), and D522's small read
    // ("login checked", r-mix-summary). Still here, each with why:
    //  - the line beside a result with a no-summary subagent and, in another
    //    run, a worker still going (D1325 (c)): text only; the second run
    //    needs the worker started through the door and kept running (as the
    //    workers feature does for its detached worker) in one store with the
    //    validation-failure recording, which this unit did not build;
    //  - a briefed leg's pointer beside its return (D369, D1331, D1361): the
    //    prompt hook now tells the pointer beside the `<agent-message>` of
    //    2.1.332 (unit fx14-return), and the steps are registered
    //    (journal-workflow-reading-fx14-return.steps.ts, r-legs' own inserts
    //    through the server); the reviewer's half passes. Held on the
    //    builder's half: its report (r-legs 67) comes before its stop (69), so
    //    no summary row exists when the line is told, and the line says so
    //    (D1363, fx14-return fix round); the Then names the row. It needs the
    //    owner's words for that Then, or a recording of a builder leg whose
    //    report comes after the turn and after its own stop. (Its D671
    //    settlement at the workflow's result is closed by D1351.);
    //  - the packet's section on the open runs (D1326): text only; its
    //    second run "with no label known" is no run any recording holds beside
    //    the recording of the first (terminal-clear-with-subagents-running);
    //  - the stuck runs, 6 of them (D1337): rec-b6-stuck-runs-turns-2 is
    //    ingested (stuck-runs-turns, 2.1.332) and FINDING: with each run
    //    launched in its own turn the build still places only the first run's
    //    subagent; at the second /clear six of the seven runs read "0
    //    subagents ... heard from none", "N lanes whose run is not yet known
    //    may be its own". It would need to place a start in its run by the
    //    client's own journal.jsonl (`started` carries the agent id) or by
    //    the launch order;
    //  - the lines that never give way (reading:196) and the list of lanes
    //    with no summary (reading:338): reworded under D693 and bound by unit
    //    fx15-rest (2026-11-28), five recordings in one store for the list,
    //    four recordings and a store for the packet; both left this list.
    // The count line's outline (D556) left the list: its 349 row was dropped
    // (D1330) and its two other rows, 0|0 and 3|3, were bound already.
    // The charter edit of D693 (2026-11-20) reworded to the recordings the
    // literals where the meaning holds: D539's briefs-give-way-first run has
    // 3 subagents not yet ended, not 30 (step A of terminal-clear-stop-
    // restart, 2.1.327; the briefs are written through the library, their
    // age by the test clock); the D567 outline's Agent-tool summary is
    // "gamma" of a general-purpose subagent (agent-tool-background-return,
    // 2.1.327); D567's unbriefed structured reply names "x" and the final
    // message is "zebra-quartz-71", and D591's prompt is "Reply with only
    // this word: zebra-quartz-71", found in the client's run file only
    // (workflow-subagent-endings, 2.1.327). Each stays listed until a step
    // reads it. Left as written, for the owner: D491's packet and read
    // ("paused", "waiting", 15:42), the 20 and 400-of-1000 scenarios, the
    // stuck-runs outline, the never-give-way scenario, the D567 row of 2
    // runs all briefed (its row of 1 run, 1 subagent and 0 briefed binds, from
    // agent-tool-background-return and workflow-1-subagent-1-call in one store,
    // by step text that matches that row alone; the outline stays listed for the
    // other), D568's "each a structured reply", D589's "most of
    // them structured replies", D479, D481 and D482.
    // The charter pass of D693 for unit 14 (search scope, breadcrumbs,
    // the count line; 2026-11-20) reworded two scenarios to recordings:
    // D545's search by name is over a run of 3 whose lanes and an earlier
    // run's lane mention "echo" (workflow-3-subagents-2-calls as "r7",
    // workflow-1-subagent-1-call as "r3", 2.1.328), and D552's only trail
    // match is "visible", which only the Bash call of workflow-subagent-
    // endings' "neutral-1" subagent holds (2.1.327). D551's no-match
    // scenario and the D556 outline's rows 0|0 and 3|3 bind as written
    // ("login" is in no recording; 3 lanes not yet ended: session-killed-
    // with-workflow-running). Waiting on the owner or a new recording: the
    // scenarios at 349 lanes, 64 or 1000 subagents and 192 earlier ones
    // (D551, D554, D556, D590, D646, D546), D545's named type searching an
    // earlier session's trail of its role, D551's summary and another
    // lane's trail sharing a word the main agent's rows lack.
    // Unit 14 (search scope, breadcrumbs, the count line; src/search-aside.ts
    // and the query tool) bound D545's search by name, D552's "visible"
    // and D551's no match anywhere, and the D556 outline's rows 0|0 and 3|3
    // (workflow-1-subagent-1-call and session-killed-with-workflow-running,
    // 2.1.328); the outline stays listed for its row of 349. It built the
    // rest from the rulings and binds none of it, each named in the unit's
    // report: the sizes of 64, 192, 349, 900 and 1000 (the owner's), the
    // one-row outlines of D545 and D551 (his ruling on them), D545's named
    // type searching an earlier session's trail of its role (needs
    // workflow-named-agent-type recorded again in a later session), D551's
    // summary and another lane's trail sharing a word the main agent never
    // writes (needs such a run recorded), and D590's and D646's 349 lanes.
    // Pinned below the charter by tests/search-aside.test.ts, from
    // recordings.
    // Read list 2 (2026-11-21, D800, D833, D834): D551's trail-only match is
    // at the recorded run of 3 (workflow-3-subagents-2-calls, "second2",
    // which only its second subagent's Bash call holds) and binds. D545's
    // default subagent at 3 is reworded but stays held: in that recording
    // the main agent's turn ends (its Stop, line 10) after all three
    // starts, so every later call of the session reads as one the journal
    // cannot tell apart (concurrent, D646) and no search is answered as a
    // default subagent's own. The recording r-search (2.1.332, ingested by
    // unit fx11-search) shows this is the client's ordinary order, not a
    // gap in the recordings: the main agent sends events of its own after
    // every subagent's start, so the rule in resolveWriter
    // (src/persistence/session-registry.ts) never tells a subagent's search
    // apart. D545's rows and the R-search rows wait on a way to name the
    // caller (the owner's decision); tests/search-caller-recorded.test.ts
    // is the canary that turns when one is built.
    // Unit fx13-caller (2026-11-28, D1240): the caller is read from the
    // call's own record, and the canary is a plain test. The named-type row
    // (reading:269) binds from r-search, reworded under D693; reading:250
    // and reading:378 bind from r-search-2 (2.1.332), reworded under D693
    // (its run of 3, its 2 lanes with no summary). Two stay held: reading:276
    // (in both recordings the launch's script and the plan mention the
    // searched phrase, which its Given rules out) and reading:365 (no
    // recording holds a workflow a worktree session launched).
    // Unit fx17-misc (2026-11-28): reading:276 binds from r-search-3. Its
    // worktree session launched a workflow (`wlive`), so the first half of
    // reading:365 is now shown (the worktree's main agent searches while two
    // of its run's subagents work: its own lane, the three lanes holding a
    // match as breadcrumbs, the count line of 2 lanes with no summary, both not
    // yet ended: tests/search-caller-recorded-3.test.ts). The scenario stays
    // held whole: no recording has a default subagent of a worktree session's
    // run, or an Agent-tool tester, SEARCHING there (r-search-3's `wlive`
    // subagents only echo), its run is finished and the one lane holding the
    // match in the Given while the recording's run is still going with three.
    scenarios: [
      // fx17-misc (2026-11-28): the line beside a result naming a subagent that
      // stopped leaving no summary, and a worker still going, binds from two
      // recordings in one store (D498); it left this list.
      "a briefed leg's pointer to its summary row comes beside its return, whether the return comes within the turn or later",
      // fx14-place (2026-11-28, D1370): the stuck runs bind from
      // stuck-runs-turns, each lane placed by the client's run file at the
      // /clear's packet; left this list.
      // The D573 outline became a plain scenario at its row of 1 (D694,
      // D732, 2026-11-20), already bound over workflow-1-subagent-1-call;
      // wholly bound now, it left this list.
      // fx17-misc (2026-11-28): D546's scenario binds from r-search-3 (2.1.332):
      // the phrase is in no script or plan, only in a file the subagents read,
      // so the rows that mention it are the subagents' own; reworded under
      // D693 and D665 (its phrase, its 1 earlier run of 2); it left this list.
      // fx15-rest (2026-11-28): reading:338 reworded to five recordings in one
      // store and bound; it left this list.
      "the breadcrumbs and the count line go to a session's own agent and to no subagent",
      // fx8-bind-reading (2026-11-27) bound the D567 outline's row 2 (the
      // third launch of workflow-reviewers-one-then-one-then-two, both
      // reviewers under a brief), D568 and D589 (workflow-subagent-endings,
      // 8 subagents) and the read of an open run (terminal-clear-with-
      // subagents-running); wholly bound now, they left this list.
    ],
  },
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
]

/** The runner's wip entries for every ruling: the feature's stem while
 *  the whole surface is open, its still-unbound scenarios once part of it
 *  has bound. */
export const wholeFeatureWip = (): Array<string | { feature: string; scenarios: string[] }> =>
  WHOLE_FEATURE_WIP.map(r => (r.scenarios ? { feature: r.feature, scenarios: r.scenarios } : r.feature))
