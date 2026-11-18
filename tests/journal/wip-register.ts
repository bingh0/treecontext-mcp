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
  // scenario-scoped wip entry in features.test.ts: no hook adapter exists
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
  // bound too, and features.test.ts carries none of them as wip.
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
  },
  {
    feature: 'journal-workflow-continuity',
    reason: 'Scoped before its build (D489, D519, D610, D541, D564, D570 and the rulings beside them): a workflow run across a /clear, an exit, a stop, a relaunch, a /restart, an upgrade and an outage. Leaves when its scenarios bind.',
    ruledOn: '2026-11-18',
    // Unit 0c bound install's wiring of the session-end and failure events
    // and doctor's row for an install from before them (D519, D607); every
    // other scenario is still unbound.
    scenarios: [
      "a workflow of <total> subagents carries on across a /clear as one run with one lane for each subagent",
      "a workflow carried across two /clears keeps one lane for each subagent and its result line arrives in the third session",
      "at a /clear the session's own registration has its end recorded with the reason \"clear\"",
      "at a /clear the Agent tool's live subagents are settled and the workflow's subagents are left not yet ended",
      "a /clear does not end the subagents still working, split their lanes, or hide the workflow from the new session",
      "an exit stops a workflow of <total> subagents with its session, settling each subagent at the session's end",
      "a session ended by a /clear stops no workflow",
      "a headless session ending with the reason \"other\" after its workflow's result leaves its run finished",
      "an exit does not leave the session unmarked, its subagents live for good, or the next session uninformed",
      "a killed session's workflow of <total> subagents is settled when the next session's start notices it gone",
      "a session registered on another machine is left as it is and a reader is told it cannot be checked from here",
      "a session still running in another terminal of the same checkout is left open with its workflow",
      "sessions from before beta.5 with no end recorded are left as they are at the first beta.5 session start",
      "a session that ends with the reason <reason> while its workflow's run is open leaves the run open",
      "a compaction while a workflow runs leaves the run's lanes and counts as they were",
      "an imported workflow run that was open when exported is kept as left and left out of the lists of runs still open",
      "a workflow stopped by <stopper> reads as stopped before finishing at the moment the journal noticed",
      "a result that arrives after the stop was noticed corrects the run to finished",
      "a workflow launched before a /clear that <event> reads <reads> when the new session's list <list>",
      "of two workflows of the same name, only the one whose task id the client's list drops reads stopped before finishing",
      "a relaunched run that the client's list names under its new task id stays open",
      "a relaunch with <replayed> replayed and <ran> run again reads as one run launched twice",
      "a relaunch before any list without it settles the earlier launch's <working> unfinished subagents at the relaunch",
      "a /restart that reports <after> afterwards is the same conversation going on",
      "a /restart is not read as an unrelated conversation",
      "<asker> asking through the tools to close a running workflow's run is refused and nothing changes",
      "<run> is still closed by hand through the tools",
      "<asker> asking from the command line to close a workflow's run is refused with the same reply",
      "a workflow's run whose result never arrives stays open, reading when the journal last heard from it",
      "a workflow's run whose result never arrives reads stopped before finishing once the client no longer lists its workflow",
      "a workflow's run left open is settled when its session <ending>",
      "a run's opener and closer read \"not yet known\" until the journal learns which session it was",
      "a run opened in a session not yet identified is never recorded as \"unnamed\"",
      "a run whose session <ending> without being identified reads \"never identified\", with why",
      "a run \"never identified\" is named when evidence turns up later",
      "a run in the state <state> has its opener or closer read <wording>",
      "a workflow's run closed with no agent named reads <ending> after <event>",
      "a workflow's run that has ended is open again when it is relaunched",
      "of <runs> \"unnamed\" runs, <named> are named from the records once and <unsettled> read \"never identified\"",
      "the doctor counts the runs read \"never identified\" and those written before beta.5",
      "the first session after the upgrade waits for the pass over <runs> runs, behind a backup, and <told>",
      "a store with no \"unnamed\" runs opens with no wait and no line about them",
      "of <tied> lanes with a tied reply and <untied> without one, the tied are given the reply as their summary",
      "a lane whose reply the records do not tie to its subagent is left without a summary",
      "a journal that is behind has the subagents' summaries in the store when the result line is put together and drops no captured tool call",
      "on a disk with no room left the notes agents chose to write are what remain",
      "a workflow of <subagents> subagents rides out <minutes> minutes in which the journal saves nothing",
      "whatever was lost during the outage is marked as a gap in the lane it belongs to, with its span",
      "an outage during a workflow neither hides its loss nor sends a subagent back",
      "an agent writing a <kind> while the store cannot be written is told it was not stored and why",
      "a result that arrives while the journal is unavailable is recorded late and the next session is told its record <outcome>",
      "a finished run of <subagents> subagents has its captured tool calls archived before its summaries",
      "a workflow of <subagents> subagents has its captured tool calls archived before any older session is moved out",
      "a read of a run partly archived says which part and where the archive is",
      "when <sign>, the doctor and the status say the assumption looks broken, from the moment the journal first saw it",
      "a new finding rides once in the next session's packet, even when other sections give way",
      "the journal goes on recording what it still receives after a finding",
      "a result with no subagent event that may be a workflow that started no subagents is said to be either",
      "a client release that stops sending subagent events for workflows does not go unseen by the developer",
      "enrichment that can no longer be read, <enrichment>, reads <reads>",
      "the doctor's workflow section lists the runs open, stopped unfinished and with a gap, and the findings of the check",
      "the doctor adds nothing else for workflows",
    ],
  },
  {
    feature: 'journal-workflow-briefs',
    reason: 'Scoped before its build (D499, D500, D502, D505, D507 and the rulings beside them): briefs, checkpoints and workers inside a workflow. Leaves when its scenarios bind.',
    ruledOn: '2026-11-18',
  },
  {
    feature: 'journal-workflow-reading',
    reason: 'Scoped before its build (D496, D491, D522, D551, D556, D567 and the rulings beside them): the line beside a result, the packet, a read of a run, searches and exports. Leaves when its scenarios bind.',
    ruledOn: '2026-11-18',
  },
]

/** The runner's wip entries for every ruling: the feature's stem while
 *  the whole surface is open, its still-unbound scenarios once part of it
 *  has bound. */
export const wholeFeatureWip = (): Array<string | { feature: string; scenarios: string[] }> =>
  WHOLE_FEATURE_WIP.map(r => (r.scenarios ? { feature: r.feature, scenarios: r.scenarios } : r.feature))
