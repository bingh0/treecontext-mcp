# Working on treecontext

Guidance for coding agents (and humans) making changes to this repository.
If you are a *user* of treecontext, you want [README.md](README.md) instead.

## What this is

A searchable chat-session journal for AI coding agents: a TypeScript
library plus an MCP server that captures a session's events (user
messages, tool calls, assistant turns) and the agent's curated notes into
a flat SQLite store, so a future session can recall prior context at cold
start — replacing context compaction as the recall mechanism and
preserving prompt-cache economics.

Retrieval is lexical (FTS5 BM25, role-weighted). There is no embedder, no
model download, no tree. No native dependency: the database is Node's
built-in `node:sqlite`. Node.js ≥ 24.16.

The design is the **minimum necessary** to honor that charter, and the
minimalism is earned rather than aesthetic: hierarchical summary trees, a
dual-tree promotion pipeline, query fusion, and a tree-sitter code index
were each built, benchmarked against this workload, and deleted.

## The spec is the tests

The living specification is the charter suite in `features/` —
owner-language feature files run by
[gherkin-node-test](https://github.com/bingh0/gherkin-node-test) through
its vitest adapter. Declined scope lives on the fence in
`features/OUT-OF-SCOPE.md`.

**When code and charter disagree, the charter wins.** Feature-file diffs
are owner-review territory — change behavior there first, deliberately,
not as a side effect of an implementation change.

**The verification rule:** a capture or storage claim only counts when it
has been exercised end-to-end — real payloads in, direct SQLite
inspection out. Reading the source is not verification. It covers the
server's own writes as much as the hooks' captures: the recovery
snapshot row (D286) compounded for three releases because the rule was
applied to what came in and never to what the drain wrote. "Real
payloads in" means recorded from the client and replayed through what
install wires (`tests/fixtures/claude-code-hooks/`, `replayRecordedSession`),
never written by hand; the client's hook events are listed beside what
install wires (`events.json`, D402), held against the block and the
recordings, and `npm run dogfood:census` counts a real session's tool calls
against the store by the client's call id. The list does not see an event the
client has that neither it nor a recording names: the hooks reference is
re-read at every client upgrade.

**Why a green suite can lie.** The review discipline is the failure
ladder, the `cino:` and `blind:` addresses in gherkin-node-test's
[docs/failure-ladder.md](https://github.com/bingh0/gherkin-node-test/blob/main/docs/failure-ladder.md):
hollow green (a scenario that exists and proves nothing) against absent
(a surface no scenario was ever written for). Two rungs this repo has
specimens of: half-lighting, a producer-agnostic promise bound through
one producer only (the bounded preview, D4, reached hook captures and
not the drain's own rows); and a fence that declared a live writer "out
of scope" (the compaction lifecycle, D35, amended by D286). A fence may
decline a promise, never a writer: anything that writes to the store is
in the charter or out of the build.

**Stand-ins live in one place.** Where a binding stands in for a party on
the far side of a door (Claude Code firing the hooks, the model inside a
headless worker, a spawner's library call, the `claude` a version check
reads), it does so through `tests/journal/standins.ts`, whose header says
what each stand-in stands in for, what it may and must never do, and the
plan vocabulary of the two stand-in processes. The helpers carry names
and confinement, not rules. The stand-in guard in
`tests/feature-guards.test.ts` fails on any mention, outside comments and
strings, of a door's own act (`GUARDED_DOOR_CALLS`: the registry's
writers, FlatStore's door methods, `claimTicket`, the door rows' metadata
builders, the echo heal), whether called, bracket-accessed by its name,
`.call`/`.bind`-ed or imported under an alias, in any steps file, journal
harness module or file under `tests/helpers`, and on a plain `insert(`
naming a door's row kind (first-moment, send-back, subagent-summary);
only `standins.ts` and the lines its allowlist names, each with a reason,
are exempt. It does not see a name assembled at run time or a door row
written through raw SQL. The binding state of every beta.3
scenario on the failure ladder, and the review mutations still needing a
scenario, are in `docs/beta3-bindings-audit.md`. A step that says an event is "as Claude Code sends it" must be
bound by a definition that takes it from the recordings through
`recordedSession` or `replayRecordedSession` (a second guard in the same
file; it cannot see a claim made in other words, or what a binding does
with the event after taking it). The stand-in processes' own payloads are
hand-written models, never the client's word.

## Architecture

- `src/flat-store.ts` — the journal. Insert/query/export, BM25 + trigram
  search, conversation windows and anchors, session-scoped dedup,
  retention valve (archive → tombstone → delete, never destroy)
- `src/persistence/` — SQLite/WAL layer: schema plus additive migrations,
  role-weighted FTS5 columns, zstd content codec, preview/index split,
  staging table, leases (leases.ts: who drains, who sweeps, whose namespace;
  no lock file), backup
- `src/server/server.ts` — the MCP server (official SDK v2,
  `@modelcontextprotocol/server`), 8 tools
- `src/server/cli.ts` — CLI: serve, install/uninstall, doctor, init, hook,
  backup, stores, ccr, export/import (the handoff file's shell door),
  config checkpoint-interval and tool-approvals, run (the ticket door's
  shell door)
- `src/server/ingestion.ts` — drains staged events into the journal
  (honest timestamps, dedup, byte valve, poison dead-letter); stamps a
  captured row's `_writer` from the hook payload's agent fields and runs
  the echo heals (session identity, writer) on `treecontext_insert` echoes
- `src/server/instructions.ts` — agent-facing handshake text; this is a
  charter surface, see `journal-agent-surface.feature`. Two cards over one
  body (D382): every session's, with the session-start routine, and a
  ticket-door worker's, served only where `serve` trusts the worker's lane
  (`trustedWorkerLane`), which tells it to begin from its first message
- `src/server/installer.ts` — agent detection, config writing, AGENTS.md
  block, doctor (one row per documented client: mode, state, remedy); the
  Claude Code hooks block (each command naming Claude Code, D404), and its (Codex) copy, naming no client, behind
  Codex's own block (src/server/codex-hooks.ts); Gemini CLI is an archived platform (D399):
  install never wires it, uninstall's archived sweep removes what an
  earlier build wrote for it, and doctor names the leftovers
- `src/server/hook-command-owner.ts` — whose a hook command is
  (`hookOwnership`, D1544, D1854), the one reading install, uninstall, doctor
  and the Codex and agy removers share: `own` by the program it runs (never by
  words its text holds), `joined` a developer's line that runs or names a hook
  of treecontext's (kept whole and said, its script kept, in every client's
  file: `hookCommandsLeft`), `other` theirs. Say "names", never "runs", of a
  joined line: which it does is not read
- `src/server/idle-compaction.ts` — Claude Code's idle-compaction key
  (D290, D304, D338): the version parse and the 2.1.290 / 2.1.302 floors,
  what install does about the key, and doctor's row for it
- `src/server/claude-event-floors.ts` — the hook event with a version floor
  (D1821): `Interrupt`, written only for a Claude Code at or above 2.1.335,
  taken out below it, left as it is where the version cannot be read;
  install's lines and doctor's row for it
- `src/server/tool-approvals.ts` — the one approval rule (D381, D390): the
  four tools install approves and the four that keep asking, Claude Code's
  and Antigravity CLI's `permissions.allow` merges (one shape, two rule
  dialects: `mcp__treecontext__<tool>`, `mcp(treecontext/<tool>)`) and
  Codex's per-tool approvals, each beside the
  developer's own rules and never over them, the record of what install
  wrote and of an off the developer chose, and every echo, message and
  doctor clause read from what the client's files decide now, tool by tool
- `src/server/codex-hooks.ts` — Codex CLI's own hooks block from 0.167.0
  (D406, D407): the events it wires, written in groups of its own after the
  developer's and converged without moving a hook of theirs (Codex keys its
  trust by a hook's place), install's record of what it wrote, the take-back
  below the floor and at uninstall, and doctor's row read from Codex's own
  `hooks/list`; whether Codex loads the file is Codex's verdict
  (`codexVerdictOf`), install's own check only what it steps around
  (`codexPlacementError`), the path resolved hop by hop (`codexHooksTarget`)
- `src/server/agy-hooks.ts` — Antigravity CLI's named hook from 1.5.3
  (D413, D414): the block (`agyHooksBlock`, five events, never PreToolUse),
  the version read (`agy --version`), the file read and changed by text edits
  (`agyHooksTextFor`), install, the take-back below the floor and at
  uninstall, install's record (`agyHooks`), and doctor's hooks clause
  (`agyHookReport`). agy has no command that lists the hooks it loaded, so
  install relies on the shape recorded working and doctor reads the file;
  agy honours no home variable we found (`agy --help`, its binary's strings)
- `src/hooks/agy.ts` — what one agy event stages (D415, D421): the turn's
  prompt at the PreInvocation numbered 0 (`turn-prompt`, never folded by the
  drain's dedup), a call's account staged at PostToolUse (`agy-call`,
  capture-marks.ts) and journaled, its account taken out in the same
  transaction, at the PostInvocation whose transcript holds its result, the
  rest and the reply at Stop; one deadline for every write of a hook
  (`AGY_HOOK_BUDGET_MS` from its start), the rest to the gap ledger; a
  ticketed worker's conversation linked to its lane at SessionStart
- `src/server/codex-home.ts` — Codex's own directory: `$CODEX_HOME` (resolved
  and canonical, as Codex names it) or `~/.codex`; a value Codex refuses to
  start with refuses Codex's step at install, uninstall and doctor; every
  Codex probe is handed the resolved directory (`codexProbeEnv`)
- `src/server/json-text-edit.ts` — a JSON text edited into a target value by
  removals and appends alone, every other byte kept (`editJsonText`): it
  renders as new text only values the caller owns whole (`owns`: this
  build's block parts, `ownsBlockValue`), never a developer's; it edits an
  element in place before it would take one out; and it answers only where
  the result parses to the target and every developer value's own text
  survives in order (`developerTextSurvives`), else null and install
  changes nothing
- `src/hooks/tool-entry.ts` — a tool call composed as its journal entry
  (`composeToolEntry`, D270), a leaf the hooks and the store both read. The
  store never imports a hook script: each runs itself where the program's
  own file is named as the hook's is (`isDirectInvocation`), so a program
  using the library would have its input read (tests/hooks/hook-imports.test.ts)
- `src/hooks/codex-calls.ts` — Codex's calls and turns at the hooks (D408):
  a `PreToolUse` held in staging as a call's account, and at a turn's end
  (Stop, Interrupt, SubagentStop) the calls with no result reported
- `src/persistence/capture-marks.ts` — staging's `captured_from` marks
  (`batch`, `pre-tool-use`, `no-result`, `no-turn-end`), the interrupted
  turn's kind and the resolved-pair key (`resolved_by`), shared by the hooks
  and the drain
- `src/persistence/call-resolution.ts` — a call's no-result or no-turn-end
  entry marked resolved by the entry that later landed for it
- `src/server/codex-client.ts` — what install and doctor ask the Codex on
  PATH (D381, D387): its version against the per-tool approvals floor
  (0.166.0), its own reading of its configuration for a directory (the app
  server's `config/read`), and on Linux its sandbox check (`codex sandbox
  -- true`) and doctor's row
- `src/server/install-state.ts` — install's own record,
  `~/.treecontext/install-state.db` (D361, D390, D976): what install wrote,
  so uninstall and `config tool-approvals off` take back that and nothing
  else. A small SQLite database changed one transaction at a time under
  SQLite's own lock (no lock file), written only by install, uninstall and
  config; an older build's `install-state.json` is imported once and left as
  it was. A record that cannot be read leaves every client's approvals
  unknown, never on, and one that cannot be locked is said to be locked
- `src/handoff.ts` — the handoff door: the import rule (importer's marks,
  `_handoff_claims`, `handoff:` lanes), the export forms (`summaries`,
  `whole`, and a run's `skeleton`), the file's self-describing head, the
  project-directory path rule, the atomic file write; `exportRun`, the one
  door's logic (gate, build, write) under the tool, the shell and the library
- `src/run-export.ts` — a run's export: the skeleton's kinds, the reply's
  first-moments line and the door-line note, and a leg's registration as a
  `leg-registration` row (the facts a claim under `_leg_registration`, read
  back as an imported leg)
- `src/references.ts` — `metadata.refs` references and lanes: the lane key
  supersession respects (`laneOfRow`: the registry's placement of the
  session first; a row with no stamp is main's only where the registry
  never held its session, D379), the writer
  an entry is shown with, and "referenced by" one hop deep; a live
  pointer's label (`pointerLabel`, D1788, D1848: the writer's own kind word in
  status, the packet's opening line and a fresh start's own lines; what is
  selected still reads the two checkpoint kinds); the retirements a pointer carries since it was
  last live (`retirementsOf`) and one entry named on a packet's line, never
  by a session id (`entryNamed`)
- `src/checkpoints.ts` — chapter summaries and bookmarks, the bookmark
  interval, the /clear session chain, the re-orientation packet, a fresh
  start's self lines for a worktree and the main checkout alike, and its
  other-lanes line (counted, at most three named with their newest
  pointer's label, D1848, never its text). The
  packet after a /clear alone reads `newestOwn` (D1830): the chain's own
  pointer though only entries outside the chain retired it, unless the
  session has moved past it since (D1832), with the line naming what
  replaced it; a fresh start, status and the search read live pointers.
  Never use `newestOwn` for those, nor `newestLive` for the packet
- `src/persistence/session-registry.ts` — the session registry (self and
  live subagents) and the writer stamp a tool-written row gets at insert
- `src/persistence/leg-registry.ts` — legs and workers on the registry
  (migration 031): run, key and its source, door and identity, the
  checkpointer, the start checkpoint(s), the parent linked or declared,
  a worker's host, process and OS start moment, re-runs, send-backs, how
  a leg ended; the phantom pass any reader of the registry runs; the run
  and key a leg's summary row is stamped with
- `src/persistence/process-probe.ts` — what this host's OS says about a
  process (exists, start moment) for the phantom pass, and on Linux which
  numbering of processes (pid namespace) an id belongs to and what a reader
  sees of another numbering from outside (D403)
- `src/run-kinds.ts` — the row kinds a run is made of (checkpoint, brief,
  run-open, run-close, first-moment, the leg's summary) and the rows the
  ticket door writes in a worker's lane (send-back) or the spawner's
  (ticket-refused, identified by its moment), a leaf the dedup identity
  reads
- `src/workflow-runs.ts` — a dynamic workflow of Claude Code as one run
  (D487, D517, D527): the launch read from the `Workflow` tool's result
  (`workflowLaunchOf`), the result from the client's task notification
  (`taskNotificationOf`), a session's open workflow runs, the run a task
  names; the hooks door writes the open (post-tool-use), a lane's summary
  (subagent-stop) and the close (user-prompt-submit) through FlatStore's
  `openWorkflowRun`, `retireWorkflowLane` and `closeWorkflowRun`. A default
  workflow subagent is a lane of the one run its session (or one it
  continues across a /clear) may hold it in: a launch kept by its task id
  in `workflow_launches` (migration 039, created by 040 where an early 039 left it out) with no result and still named by
  the client's `background_tasks` list (hooks/background-tasks.ts, at Stop
  and SubagentStop); `session_registry.workflow_run`, found by agent id
  along the /clear chain (`workflowLaneOf`); a /clear leaves these lanes
  not yet ended (D490, D637); its rows
  are written by `workflow-subagent@<agent id>` with the run as
  `_writer_run` (`agentStampOf` in session-registry.ts, one spelling for the
  drain, the door, the tools and the echo heal). Where that rule cannot say
  which run (two joinable, a named agent type started while a workflow
  runs, a start ahead of its launch's row, or a second launch in the same
  turn, which demotes the turn's start-time joins) the subagent is a lane
  of its own whose run is not yet known (D669; migration 042,
  `workflow_wait`, stamped `<type>@<agent id>` with no run), never a
  guessed run, until its stop's `agent_transcript_path`
  (`.../subagents/workflows/<runId>/...`, `workflowRunOfTranscriptPath`,
  `placeAtStop`) or, at a run's result or a list dropping it, the client's
  run file of that run or another still joinable (`placeFromRunFile`)
  places it, by `placementOf` (a run the session launched; the path
  outranks a join by counting, and undoes one where the run it names has no
  launch on record: the lane waits for that run, as one that stood in no
  run does from such a stop on, and the run's first launch, recorded late,
  places it, `placeLanesAwaitingLaunch`; two files naming it
  place it nowhere); the
  Agent tool naming a subagent (return, background launch, notification)
  ends its wait. Both signals are assumptions (D670): absent, nothing is
  placed. A waiting lane names the runs it may belong to
  (`workflow_candidates`, migration 043); `FlatStore.runLanes` counts, as
  `run_not_yet_known`, only the waiting lanes naming that run, and a lane
  whose every candidate run ended with its file found naming it nowhere
  stops waiting (no workflow's). The files are read before the write lock,
  at most `RUN_FILES_TOTAL_MAX_BYTES` (16 MiB) at one result or drop
  (`readRunFilesFor`). Each lane says what placed it
  (`workflow_placed_by`). Every placement change (a join, a wait, a stop's
  or a file's placement, the Agent tool's claim) marks `workflow_restamp`;
  the drain stamps the lane's rows anew, a bounded page a tick, the run its
  summary, remarks and resume mark carry included, keeping the replaced
  stamp (`restampPlacedLanes`, `_writer_restamped`); a failed read leaves
  the mark. The valve keeps every launch of a run a lane waits on
  (`LaunchGate.runAwaited`)
- `src/subagent-endings.ts` — what a subagent's ending is (D492, D536,
  D547, D607, D608, D611, D647): the registry keeps evidence only (its own
  stop's `stopped_at`; `ended` `no-stop` with `noticed_at`/`noticed_by` when
  something else showed it over: the failure event, its workflow's result,
  the client's list no longer naming its workflow, the Agent tool's return
  or the subagent's task notification, a session's next start; the
  client's stated error `client_error`; the reply it handed back through
  its own `StructuredOutput` or `SubagentHandback` call, `reply`; a resume's
  `resumed_at`; migration 041), and `subagentOutcomeOf` reads one of three
  outcomes or live from it at read time, never written into a row. An
  earlier build's `cut` on a subagent reads as "ended without a stop
  event"; only a worker the door saw ended by a signal reads "cut". A start
  under an id a registration holds is that subagent live again in its one
  lane, a `subagent-resumed` row (`FlatStore.markResumed`: the lane's
  writer, `_writer_src` `store`, captured, no role, ranked as a tool event:
  run-kinds.ts JOURNAL_LINE_KINDS, fts-columns.ts) marking the point. A failure event
  is held and acted on in ONE transaction (`FlatStore.landHeldEvent`), by
  the hook at receipt or by the drain moving it from the pending ledger,
  line by line: a line that fails is put back, the rest land, and after
  HELD_LAND_ATTEMPTS it is set aside whole (`held-events-set-aside.jsonl`)
  with a gap record; the hook makes the ledger id before it lands, so a
  re-pend is known as held; never one a merge or an archive restored. It outranks another noticer's settling, and an undo never
  brings back a subagent it named; one naming no subagent is a
  `turn-failed` row (captured, no role, ranked as a tool event) in the lane
  of the agent whose turn failed: a worker's, the session's self, else the
  unknown lane. The reply held on the registration (cut at `REPLY_HOLD_CAP` by
  the held events' rule, valid JSON, marked) is released at the stop or
  the settling. The client's files (a workflow's run file at a run's read,
  a subagent's transcript at its stop for its remarks before its reply,
  D690) are read only through `readClientFile`: under the directory of
  the session's own transcript, no symlinked directory on the way, no
  blocking, no final symlink, regular files within a cap; remarks are a
  captured assistant row written after the summary and the end, never able
  to cost them; a run file counts only where its
  lines name one of the run's subagents; extra detail nothing depends on.
  `FlatStore.runLanes` puts each lane's reading in a run export's head. A
  lane with no end on record from before 0.1.0-beta.5 reads
  `OUTCOME_NO_END` (D1780, D1781: `beforeBeta5Of`, no `started_schema` of its
  own, started before the first stamped session, not resumed or seen at work
  since), counted apart; every subagent registration writes `started_schema`
  from beta.6
- `src/runs.ts` — a run's reads: checkpoints in effect (an imported
  one's supersedes claim believed), the store's numbering, briefs in
  effect and of a key, a run's open and close, and `RUN_ROWS_SQL`, the
  plain-SQL read-back
- `src/key-lookup.ts` — the key lookup's whole reply, the harness's
  through the library and the agent's through the query tool's
  `key_lookup` mode: the checkpoint(s) in effect, the flag in words, the
  pointer to the writing leg's return, the run's facts, each leg's state
  and the checkpoints it wrote
- `src/trail-preview.ts` — a lane read gives a subagent's report once
  (D1835 to D1837): on `writerTrail`'s page alone, the row of the call it
  handed the report back through is shown as its preview where a summary
  on the same page, of the same subagent, holds the same report (the row
  composed again from the summary's text is the stored row). Never look
  for the summary past the page: no reply may preview a report it does
  not also give whole
- `src/ticket.ts` — the ticket a headless worker carries in its
  environment (`TREECONTEXT_TICKET`, one JSON object) and the lane the
  door named (`TREECONTEXT_WORKER_SESSION`): minting, and the one reader
  every door uses, whole, damaged, blank-keyed, keyless or silent
- `src/client-session-env.ts` — the client-session variables the ticket
  door never hands a worker (D389): a named list per client, each name
  with the evidence it was seen, never a prefix
- `src/first-moment.ts` — a leg's first moment for both doors: what it is
  composed from (brief, checkpoint(s) in effect, flags, the predecessor a
  recovery leg recovers), the first message, treecontext's own lines
  (state, not history; invalid instructions; the send-back reason), and
  the metadata and boundaries of the rows the door writes in the lane
- `src/ticket-door.ts` — the ticket door's process half: `spawnWorker`
  (the library spawner; `treecontext run` is the same call), the
  send-back decision, the not-started rule, retirement at exit with the
  summary row, `claimTicket` for a worker with no wrapper
- `src/server/run-command.ts` — `treecontext run`: the ticket from flags,
  `--ticket` or the environment, the worker's stdout passed through, the
  door's one line on stderr, the worker's exit code
- `src/persistence/writer-heal.ts` — the echo heal that sets a
  tool-written row's writer exactly at the drain, undoes what a wrong
  first stamp did across lanes, and applies a supersession held as
  pending under a stamp that was not exact (D420)
- `src/persistence/lane-scope.ts` — the lane read (D376, D374): a placed
  lane's rows (`main`, `worktree:<name>`) read from the session registry
  at query time, as a search scope (its sessions minus helper trails,
  helpers' reports by parent link, its imports, never an `unregistered`
  row) or a writer's trail (the own agent's rows); `placedLaneOf`;
  `placementsOf`, the sessions' placement every pointer reader reads once
  per call (D379, references.ts `laneOfRow`: the registry places the
  session's own agent's row first, the stamp decides otherwise)
- `src/persistence/reference-index.ts` — the `node_refs` reverse index and
  the triggers that keep it
- `src/persistence/curated-index.ts` — the partial curated unique index,
  and a ticket-door worker's by its session (D391), spelled once
- `src/persistence/metadata-filter.ts` — a metadata filter's flat keys as
  SQL predicates (D268); the rest stays on the pool post-filter
- `src/hooks/` — journaling hooks. Claude Code is the verified reference
  platform, and Codex CLI runs the same scripts through the block install
  writes for it (`--client codex`, D406); the unwired adapters left the build
  with the experimental flag. `subagent-start`
  and `subagent-stop` register and retire subagents and are the hooks door
  of a leg (the inference from the role's brief, the first moment under
  the client's 10,000-character cap, the send-back once); `post-tool-use`
  serves PostToolUse, PostToolUseFailure (D400) and PostToolBatch (D401,
  the batch's account of calls no event of their own captured, told by
  `tool_use_id` against staging) and adds the leg's pointer beside the
  Agent tool's result; `session-start`
  retires a leg left live as cut and makes a `claude -p` child with a
  ticket a worker, never a self; `stop` sends that worker back once;
  `git-self.ts` reads where a session runs (worktree, branch) for its
  registration; `session-end` and `stop-failure` hold Claude Code's
  SessionEnd and StopFailure as sent (`held-event.ts`), the failure acted
  on in the same transaction
- `src/hooks/interrupt.ts`, `src/interrupted-turn.ts` — a turn interrupted
  on Claude Code (D1816 to D1820): the turn's line (kind
  `interrupted-turn`, `FlatStore.recordInterruptedTurn`), written at once
  by the hook's own door, one per lane and prompt id, never staged and never
  a capture gap; then, from the client's transcript, one `no-result` entry
  (staging's `captured_from`, as Codex's at a turn's end) for each call of
  the interrupted message the session holds no row for. Which calls: by the
  message, never by the client's denial mark, which a call a rule refused
  carries too. The client's result text ("rejected") is never copied. It
  ends nothing and asks nothing
- `src/persistence/held-events.ts` — the client events held before the
  journal acts on them (migration 038, `held_events`; D519, D607, D637,
  D647): never in staging, which every build's drain journals and purges,
  so no drain of any build reads them; a hook that cannot write the table
  (a store below 038, a refused write) keeps the event pending beside the
  store, one file per event under `held-events-kept.d/<session>/`
  (pending-events.ts; an earlier build's `held-events-pending.d/` and
  `held-events-pending.jsonl` are still read), which this build's drain moves
  in once by its ledger id. A failure
  event is acted on by whoever inserted it (subagent-endings.ts
  `actOnFailure`); a session's end is recorded on its self registration and
  an exit settles what it held open (session-ends.ts). The valve
  archives and deletes a session's held events and its ended
  `workflow_launches` with the session: a launch with its result, or one
  the client stopped listing whose mark is a day old
  (`UNLISTED_SETTLED_AFTER_SECS`) with no lane of its run live by
  subagent-endings.ts's reading; any other launch stays, as the registry's
  rows do (its run may go on across a /clear, and a later list clears a
  wrong mark). Held events and launches (gated alike) whose session is no
  row's session go to a `held-unplaced` archive from whichever namespace's
  sweep runs first, once per five minutes for the store, older than the
  later of the oldest kept session's latest activity (any row of any class
  counts as kept; handoff lanes left out) and 30 days ago; the default
  namespace's gauge counts those held events. What stays untrimmed:
  stranded rows newer than that cutoff, a launch the gate keeps, and
  everything in a store with no archive destination. An archive's plain
  import restores both, each once, only where a row of the store places
  their session (else it says how many it left); `stores merge` carries
  both
- `src/hooks/door-wait.ts`, `src/hooks/door-replay.ts`,
  `src/hooks/replay-context.ts` — the upgrade's window (D265, D563, D564):
  a hook of this build meeting a store below its schema (an older server
  still serves it; hooks never migrate) keeps every event its door acts on
  whole in the held events' pending ledger, in arrival order with its
  moment (`DOOR_EVENT_KIND`): a subagent's event entirely, its captured row
  included, so no older drain journals it under a shared writer; the main
  agent's door events (a launch, the Agent tool's result, a task
  notification, a stop's list, a session start's settling) with their row
  staged as today. An event of a session that has one waiting waits too,
  whatever the schema (its session's directory is the mark, removed by the
  drain). 0.1.0-beta.5's drain replays every event it finds under
  `held-events-pending.d`, so this build keeps none there, and reads both
  names through the same functions (pending-events.ts `heldPlaces`, D1865);
  each event says the schema it waits for (`needs`, that of the build whose
  hook kept it), and a drain below it leaves the line and its family alone.
  What no build here can take is said (`heldForLaterBuild`: doctor, a
  session's start, `stores merge`). Never rename the directories again for a
  later build, and never drop `needs`.
  This build's drain replays them in order through the hooks' own code
  (`handlePostToolUse`, `handleSubagentStart`, `handleSubagentStop`,
  `promptDoor`, `noteBackgroundTasks`, `sessionStartDoor`), each in ONE
  transaction with its mark (a `door-event` row in held_events by its
  ledger id): every hook open is the drain's connection
  (`replayHandle`), the moment, store, namespace and client the ones
  recorded at receipt, nothing printed; what the moment decided (a brief
  at a start, a send-back, a line beside a tool result) is a gap record,
  never attempted. A failed line is put back with its session's later
  lines, set aside after HELD_LAND_ATTEMPTS (bounded, SET_ASIDE_MAX_BYTES,
  said by doctor's "Held events" row). Lines are acted on in families
  (sessions a /clear links, and every session a subagent's events came
  under), each in ledger order, families interleaved by moment; a failed
  line holds back its family; the event loop runs between lines. An
  event's ledger id is derived from the client's own id for its occurrence
  where the payload has one (a call's `tool_use_id`, a batch's call ids, a
  task notification's text), so a copy is acted on once; any other event
  keeps its receipt's own id, and a copy of it is acted on twice (the
  visible side: a real second stop or failure is never dropped). An event
  cut past the soft bound carries the mark in its own cut fields; its
  session gets one gap row when its window ends. A merge refuses a source
  with events still waiting; a session start says, once, while events wait,
  and the first one after a replay says how many of how many sessions were
  replayed (`doorReplayLine`), what could not be only when anything could
  not
- `src/other-hooks.ts` — another tool's hook that takes the place of
  treecontext's answers or refuses its calls, on Claude Code (D1895 to D1897):
  the rule over a PostToolBatch and each call's own staged row
  (`sightingsOf`; both conditions stand, since the client itself files an
  answer over 50,000 characters away), the record in `store_config`, doctor's
  row and its three choices, and the line told once on a machine
  (`~/.treecontext/other-hooks-told`). Never judge by a hook's name, never
  edit another tool's hook
- `src/hooks/hook-client.ts` — the client a hook runs for (D404): named
  by the command install wrote (`--client <name>`, handed on by the hook
  script), never read from the payload; the clients whose own events state
  how a call ended
- `src/hooks/hook-store.ts` — a FlatStore over a hook's own connection
  (`migrate: false`, at this build's schema only), so the hooks door writes its rows
  with the ticket door's code
- `src/hooks/gap-ledger.ts` — the events a hook could not write while the
  store refused them, kept beside the store; the drain writes each as a
  capture-gap row
- `src/session-beacon.ts` — which session a server serves
  (`resolveCcSessionId`): told explicitly, else by the client's process (the
  pid-keyed marker; never read on Windows, D1812), else by the call's own
  record (D1810), else guessed from the live markers; on a /clear the
  session-start hook reads the predecessor session from the marker before
  rewriting it (on Windows not found, or by a number given out again the
  wrong one)
- `src/hooks/call-record.ts` — the call record (D1240, D1810): one file per
  treecontext call, written by Claude Code's PreToolUse hook under the
  call's id, naming the session and the calling agent; the server's `takeCall`
  reads and deletes it, and `sessionToldBy` says whether it may name the
  call's session (the tool served, at most `CALL_SESSION_MAX_AGE_S` old)
- `src/persistence/recovery-snapshot.ts` — the recovery snapshot row the
  drain writes after a compaction (D286), claimed only in its own lane
  (D375)
- `src/server/bindings.ts` — project identity → store name
  (`~/.treecontext/bindings.d/<fingerprint>.json`, one file per project,
  created whole and only if absent, no lock; the older `bindings.json`
  frozen, read for a project with no file yet; keyed by the git remote or
  the project root; docs/project-identity.md). The project root is the
  nearest repository git accepts, else the directory itself: a `.git` is
  checked for the shape git accepts before it counts, never taken on its
  name (D419), every file of it read bounded and only if regular;
  `resolvedGitRoots` is the one resolution the binding, the config file
  and a session's placement (`hooks/git-self.ts`) all read, so they never
  disagree; doctor's "Project root" row names what was passed over and an
  earlier binding to a stub's directory, with the merge command, moving
  nothing
- `src/tools/stores.ts`, `src/tools/store-merge.ts` — `treecontext
  stores` (list, rm, prune) and `stores merge`
- `src/server/sidecar-blob.ts`, `src/server/ccr-pane.ts` — the sidecar
  panes written beside the store (journal, threads, trail) and
  `ccr wire`, which lists them in ccr's config
- `src/server/store-audit.ts` — the self-audit queries doctor runs
- `src/server/config.ts` — the TOML config loader (project
  `treecontext.toml` over `~/.treecontext/config.toml`)
- `src/server/agents.ts` — the agent registry install reads (detection,
  config paths and formats, hooks); Antigravity CLI (`agy`, D383), detected
  by its command or `~/.gemini/antigravity-cli`, gets its named hook from
  agy-hooks.ts (D413), and `~/.gemini/GEMINI.md` is its instruction block
  alone (D399)
- `src/server/shielding.ts` — output shielding (`--shield-threshold`)
- `src/forks.ts`, `src/fork-move.ts`, `src/fork-owner.ts`,
  `src/fork-history-read.ts`, `src/hooks/fork-event.ts`,
  `src/hooks/fork-acting.ts` — a session the client starts as a fork
  (`features/journal-forks.feature`; D860, D862, D885 to D907, D1040, D1065,
  D1140, D1155 to D1158): the link by evidence, what a `/branch` carries and
  gives back, the read through a branch
- `src/session-ends.ts` — a session's end and a session found gone, and what
  an exit settles (D519, D528, D637, D966 to D969)
- `src/persistence/migrations.ts` (`prepareMigrationBackup`) and
  `src/persistence/backup-verdict.ts` — the pre-migration copy: a fresh copy
  of the store as it is first; an earlier one kept as a twin or set aside
  under `.earlier-<ms>-<8hex>`, never an empty name (D1160 to D1164)
- `src/hooks/workflow-result.ts`, `src/workflow-result-line.ts` — the line
  beside a workflow's result (D496 to D498, D630)
- `src/search-page.ts` — what decides a page of a search, in one place
  (D1915 to D1919), a leaf with no SQL: `SERVED_RULE`, the one table of the
  numbers that shape a page (the column weights and a subagent's report's
  own, recency and the fusion's constant, the candidates read, the seat,
  chapter over bookmark, the common words, the page size and the window,
  the adaptive count's ceiling and the three numbers of where it cuts),
  and `LIBRARY_RULE`, the same with recency off, a page of five and no
  window; `planPage`, which settles what a call asked against a rule; and
  `rankPage`, the stages in their one order: recency fusion (`newnessOf`,
  the one reading of how new an entry is), the adaptive count, chapter over
  bookmark, the cut, the seat, a listing by time, the namespace weights.
  `FlatStore.query` reads the candidates the plan asks for (eligible by
  `FlatStore.eligibility`, the one assembly the seat's probe and the
  reply's aside read too) and hands them over; the query tool hands the
  store what the call asked and `SERVED_RULE`, and does nothing to what
  comes back. Its header lists every caller and the rule it gets
- `src/search-aside.ts` — what a search reply carries beside its hits for a
  session's own agent: where else to look, by name and never by a count
  (D1925 to D1929), that nothing matched anywhere, the count line, last
- `src/search-names.ts` — which names those are, a leaf with no SQL
  (`whereElse`): the lanes of the trails the scope left out whose best entry
  holds more of the words than every hit, then the best entry holding a rare
  word no hit holds (`RARE_WORD_SHARE`). `FlatStore.searchAside` hands it
  the index's list of entries for each word and a walk over the entries the
  search may show; nothing is said of an entry the walk did not admit. The
  words of the orientation search (`src/orientation-query.ts`, the one
  spelling the handshake and install's texts read) count for nothing
- `src/run-read.ts`, `src/workflow-run-census.ts`,
  `src/workflow-run-close.ts`, `src/workflow-handoff.ts` — the run read
  (`treecontext_export` with `run`) and the one census behind it and the
  result line, who may close a run (no one, D542), and what a handoff
  carries of a run
- `src/hooks/admission.ts`, `src/hooks/door-hold.ts`,
  `src/persistence/outage.ts`, `src/persistence/held-marks.ts`,
  `src/persistence/pending-events.ts` — a hook learns from its own write
  that the store cannot be written, keeps the event whole beside the store,
  and the drain replays it (D563 to D565, D588); a workflow's launch refused
  after its call's row landed is kept too, its door part alone (D1934), where
  every other later refusal is a gap
- `src/persistence/capture-seq.ts` — the capture sequence number that orders
  rows of one instant (migration 045, the owner's ruling of 2026-11-20)
- `src/worker-starts.ts` — which lane started a `treecontext run` worker
  (migration 046; D507, D508, D530, D531, D633)
- Migrations 044 to 052 (`src/persistence/migrations/`): 044 names the runs
  recorded as "unnamed", 045 numbers rows, 046 worker starts, 047 the notes
  index, 048 the recovery snapshot's tool column, 049 the guessed-note
  reclass, 050 the `/clear` carrier, 051 `list_seen_at`, 052 the `/clear`
  mark's triggers. 053 gives those triggers every subagent but a worker, 054
  fences the client's own side calls, 055 re-indexes the treecontext
  calls Antigravity CLI journaled whole (D1792, `echo-reindex.ts`), and 056
  re-indexes what the client delivered as a prompt, subagents' summaries and
  the store's own notices (D1823 to D1825)
- `src/persistence/fts-columns.ts` — the four index columns and which one a
  row's words go to by who wrote it (`attributeColumn`); what counts as a
  delivery of the client's (`isMarkedDelivery`, `isDeliveryRow`), a summary
  or a notice of the store's; `summaryRowSql`, a summary's marks as the
  search's score reads them (D1916). The weights are in search-page.ts; the
  score as SQL (`scoreSql`, `scoreParams`) in `src/persistence/fts.ts`
- `src/prompt-kind.ts` — whose a prompt is (`promptKindOf`,
  `isClientEnvelope`), read whole; a leaf the prompt hook and migration 056
  share

## Design decisions worth not re-litigating

1. **Flat store, lexical retrieval.** FTS5 BM25 with per-role column
   weights (user/note 1.0, assistant prose 0.25, tool output 0.1; D260 amended by D272).
   What the client delivers as a prompt and the store's own notices are
   searched as tool output, a subagent's summary as prose (D1823 to D1825). Recency fusion is served at 0.25 (D56 amended by D273). Dense retrieval has
   no seat at any tier; if it ever earns one it enters as a fused, opt-in
   second ranked list — see the fence.
2. **Capture is judged by one question:** if a future agent needed this
   moment, is it in the store? No invocation is ever filtered out.
   Repo-reading tool output is trail (bounded preview, re-derivable);
   execution and external output is treasure (kept in full behind the
   preview/index split). Dropped events leave visible `[capture gap]`
   markers.
3. **SQLite/WAL persistence.** Crash-safe writes, concurrent readers.
   Additive migrations auto-run; destructive ones need explicit opt-in.
4. **Retention never destroys.** The byte valve archives whole sessions
   (fsynced before any row moves), tombstones them, then deletes. No
   archive destination → demote but refuse to evict. Only the human
   deletes.
5. **Library first.** Any Node program that opens the SQLite file gets the
   same journal; the MCP server is one consumer, not a gatekeeper.

## Build and test

```bash
npm install
npm run build
npm test          # the full test suite + the charter suite
npm run lint
npm run typecheck
```

### Running tests (gherkin-node-test; reasons: https://github.com/bingh0/gherkin-node-test#running-the-suite)

Each feature runs in its own test file (`tests/journal/shards/<feature>.test.ts`
for the charter tier, `tests/features-design/<feature>.test.ts` for the
design tier), so the features spread over vitest's workers and the longest
single test file sets the time of a full run. The reporter that joins the
shards is listed in `vitest.config.ts`.

- While working, run one scenario or one feature with one name filter,
  aimed at the test file that holds it. A scenario is named
  `<Feature title> :: <Scenario title>`:
  - charter: `npx vitest run tests/journal/shards/<feature>.test.ts -t "<Feature title> :: <Scenario title>"`
  - design tier: `npx vitest run tests/features-design/<feature>.test.ts -t "<Feature title> :: <Scenario title>"`
  - a whole feature: end the filter at `<Feature title> :: `
- A name filter that runs no scenario and no test anywhere in the run is
  red (gherkin-node-test 0.12.1, with the reporter): a misspelled filter
  fails instead of reading as green.
- A filtered run, or a run of some test files, writes no
  `run-manifest.ndjson` (and the design tier's) and does not check for a
  feature nobody runs. A full run (`npx vitest run`, no file path) writes
  both: if it changed a manifest, a scenario's status changed.
- Never pass `--reporter` on a command line: it replaces the config's list,
  drops gherkin-node-test's reporter, and every shard then fails. Put extra
  reporters (a JSON one, say) in `vitest.config.ts`.
- Keep `GNT_SHARD_DIR` out of `LEAK_KEYS` (`tests/helpers/cli-spawn.ts`):
  it is how the reporter reaches the workers. Stay on vitest's forks pool:
  under threads four design scenarios fail, because they redirect HOME.
- Run the whole suite once before handing work back.
- During a stage run target-only mutants for what changed. Before a release
  run the full mutation table.
  The table is the files of `tests/mutants/` (a unit adds its own file)
  and the runner is
  `node scripts/mutation-check.mjs` (`--changed <ref>` for a stage, no
  argument for the table). Every mutant runs against its named target only,
  after an unmutated control of that target. The run stops at the first
  mutant that is not RED: fix the binding (or the row, if the mutant is
  stale or changes nothing) and run again; it skips what is already RED on
  unchanged files. It prints each run's time and names slow targets: narrow
  a slow target before adding more mutants to it. A row
  whose `find` text is no longer in its source file exactly once fails
  `tests/mutation-table-guard.test.ts`: re-aim it in the change that moved
  the code. A reviewer's hand
  mutations go into the table as rows, not into a scratch script.
- Run long commands in the foreground with a time limit, never in the
  background with a sleep loop.
- The strict lint is a guard test (`tests/feature-guards.test.ts`, calling
  `lintFeature(text, file, { strict: true })` on every `.feature` file).
- Fix a vague Then (`vague-then`) with a stronger binding or a recorded
  ruling. Never reword the step down to what the binding already proves.
- Raise a concurrency level, thread count or number of mutants at once only
  after repeated green unmutated whole runs at the new value under its real
  load. Record the measurement where the default lives.
- Use one time factor for waits (ABDD_TIME_SCALE, 1.0 when unset).
- Start no more heavy runs at once than the machine's limit
  (ABDD_HEAVY_JOBS), counted across all agents. When it is unset, run one
  at a time.
- Mutation is `cino:binding`'s catch alone. Spend the time a faster suite
  frees on the other catches: assert what the far-side system observes,
  replay a recording of it through the installed door, count a universal
  against its own list or record. A report that ran only mutation says it
  reviewed one rung, never "verified".
- The step-role line on a failed step is information. Never count or
  discard a catch by a step's role.

Run the server directly during development:

```bash
npm run serve                       # stdio transport, from source
node dist/server/cli.js doctor      # after a build
```

## Code style

- TypeScript strict mode, ES2022, ESM
- Named exports only, no default exports
- Type annotations on all public functions and interfaces
- Logging to **stderr** — stdout is reserved for the MCP stdio transport
- Vitest for testing

## Things to watch for

- A number that shapes a search's page lives in `SERVED_RULE`
  (src/search-page.ts) and nowhere else (src/adaptive-count.ts holds none:
  where an adaptive page is cut is the rule's `adaptive`). Both tables are
  frozen: try a number with a rule of your own (`{ ...SERVED_RULE, recency:
  0.1 }`, its weights checked as `roleWeights` is), never by assignment. A
  bm25 call over the index is written in `scoreSql` alone, a test helper's
  too (guarded in tests/search-page-weights.test.ts). The handshake's long
  form spells the weights and the recency in words
  (src/server/instructions.ts): a change of either rewords it. A default is settled by `planPage`
  and never in the server or the store, and a step that moves, adds or
  drops a hit is a stage of `rankPage`, in its place in the order (D1915,
  D1918): never sort, filter or re-rank what `store.query` returned. A
  search reads what makes a row eligible through `FlatStore.eligibility`
  (D1917), the aside too. Every search of the generated journal is recorded
  (`tests/fixtures/search-page/generated-pages.json`, held by
  tests/search-page-differential.test.ts): a page that differs is a change
  of behaviour; record it again only with the ruling that changes it
  (`npx tsx scripts/search-page-diff.ts record-generated <the file>`), and
  read which pages moved. The same script runs two builds over a copy of a
  real store and prints counts
- A change to what a search's page holds is judged by the page judge
  (`npm run bench:judge`, `bench/page-judge.ts`, D1920; how to read it:
  bench/README.md): two rules of `bench/rules.ts` over kept copies of real
  journals, or one rule over a copy before and after a migration. Never write
  the search again to try a number, and never keep a copy inside any
  repository or name a developer's store in it. A new family of entries whose
  place matters gets a set of its own (`bench/lib/judge-sets.ts`), its words
  in README; an error of the judge's prints as its kind alone unless it is a
  `JudgeError`, whose words may hold nothing of a store
- A name, a path, a writer, a run, a key or an id is printed on a line
  through `printedName` or `printedId` (src/packet-limit.ts), or
  `quoteClientText`, never raw: an imported row, a merged one or a caller's
  metadata sets it, and a line break in it writes lines of its own into the
  packet (D1860). Never through `clip`, which keeps such characters because
  a developer's turn keeps its emoji's joiners; an entry's text is quoted by
  its first line, `firstLineOf` (references.ts, D1861). Clean where it is printed,
  never where it is stored. A new printed field gets a row in
  tests/packet-printed-fields.test.ts and a mutant
- A stored entry's date may be any number a file can hold. Write one as text
  through `isoMoment` (src/packet-limit.ts, D1888), never
  `new Date(t * 1000).toISOString()`, which throws past the calendar's end.
  Open a connection through `openRaw` or `openNodeSqlite`, never
  `new DatabaseSync`: they read an integer past 2^53 rounded, where
  node:sqlite throws (`roundedRead`, D1887)
- A pointer in the status reply carries its id, label, lane, age,
  opening words and what it replaced, never its metadata or its moment
  (D1844, D1850): a reader that needs either exports the entry. The reply is one line of JSON
  and `namespace` stands before `resume_pointers`, which the echo's namespace
  reader needs (`echo-correlation.ts`). Scope "all" lists each lane's newest
  pointer first and says what it left out (D1846); a caller the server cannot
  place, or a ticket-door worker, gets the flat list, newest first
- The packet's line that no entry authorises anything new is
  `packetRecordLine` (record-guidance.ts), told what the packet opens with
  (D1847, D1848); the AGENTS.md block install writes keeps the whole sentence
  (`BLOCK_RECORD_LINE`), as the two tool descriptions do
- A run's open or close row written through the tools while the writer
  stamp was not exact (provisional, concurrent, ambiguous) names nobody:
  `_by_src` is `pending` until the call's echo heal sets `opened_by` /
  `closed_by`, the line, and an inner run's parent leg. Never fill them
  from the insert-time stamp; `_by_src` `caller` marks a `by` taken from
  the caller's metadata when no stamp could be read at all
- The auto-capture dedup window is kept per agent (D509, D510):
  `dedup_anchors` is keyed by `anchorKeyOf` (the session, and a subagent's
  agent id within it), never by `sessionOf` alone, so two subagents' (or a
  subagent's and the main agent's) identical calls keep a row each
- Content in `nodes.content` may be zstd-encoded — decode with
  `persistence/content-codec.ts`, never assume plain text
- A subagent's compaction summary is a row of its own lane (D1905 to D1908):
  the PostCompact hook stages the payload's `agent_id`, and `agent_type` with
  it only, never alone (`--agent` sets it on the session's own); the drain
  stamps it by `agentStampOf`, never `claude-code` with an id beside it. The
  lane's search reads no such row (`LANE_OWN_KINDS`) and leaves it to the
  trail, which a reply names and never counts (D1925). A hit on any
  compaction summary is cut at
  `COMPACTION_SUMMARY_PREVIEW_CAP` by its kind, at the read (`summaryPartOf`,
  D1910), from where the summary begins after the client's `<analysis>` notes
  (`notesLengthOf`, src/compaction-preview.ts, D1911), both sides counted, in a
  window too: never stamp `_preview_len` on one, which would also cut what
  retention keeps of it
- A ticket-door worker's compaction summary is a row of the worker's lane
  (D1912): the event names no agent, so the drain knows the worker by its
  session (`workerLaneOf`), as it does the worker's other captures (not yet
  those of a worker run with `claude --agent`: a row with an agent type and no
  id is read as no worker's, a known gap); a side call
  there stays `claude-code`. The starting session's search leaves it out; a
  reply that names the worker's lane names it by the worker's session
  (`worker_session`, D1913, D1928), never by the
  agent id `worker`, which every worker bears. It is not the worker's own write
  (a damaged ticket's worker is not ended by it)
- A compaction's summary is one entry, however late the client delivers it
  again (D1784): `compactionSummaryHeld` (flat-store.ts) folds it into the
  lane's summary of the same text (session and agent id, D1909, never the
  writer, which a late placement changes) with no time limit, the first keeping
  its moment; the drain reads this store's own summaries alone, an import
  and a merge also a copy landed as a side call (so a redelivery after a
  restore or a merge brought the first in, or after retention demoted or
  evicted the first, is a second entry)
- An imported or merged summary that names no agent type is fenced unless
  an agent's lane wrote it (D1619, D1785, `landsAsSideCall`): a writer that
  is absent, its agent id, `main`, `worktree:`, the client's or the
  store's, or no agent id. A ticket-door worker's `worker`/`worker` is a
  worker's report (D1786)
- `metadata.created_at` is the event's moment; `ingested_at` is the
  drain's. Honest timestamps are what make temporal recall trustworthy
- Tree-era stores (embedding blobs, `backend_mode='tree'`) still open, but
  refusal is loud and read-only — never "migrate" one silently
- The `embedding_*` columns of `nodes` are kept, and empty in every store this
  build makes; a tree-era store may still hold its old ones. Nothing reads or
  writes them, and dropping them needs a table rebuild that would renumber the
  search index (migration 019). `embedding_model` is read only to tell a
  tree-era store
- `_writer` and `_writer_src` (and the rest of `WRITER_STAMP_KEYS`) are
  stamped by the store, never trusted from a caller: the insert tool drops
  a caller's copy, as it drops caller `_handoff_*` keys
- `_over_cap` (in `WRITER_STAMP_KEYS`, and a handoff claim on import) is the
  store's mark `{size, cap, second}` on a checkpoint accepted past the
  16000-character cap (D321); the cap counts code points with `charactersOf`.
  A refusal lives in `session_registry.cap_refused`, on an exactly named
  writer's registration; made under a non-exact writer stamp it is `pending`
  with its candidates until the call's echo (carrying `refusal_id`) moves it
  to its writer, in `cap-refusals.ts`. A writer with no registration is never
  refused, and the store keeps no refusal ledger outside the registry (D359)
- Imported rows live in `handoff:` lanes (`session_id` =
  `handoff:<claimed session>`); the file's identity claims sit under
  `_handoff_claims`, never at the top level
- A row written through the insert tool (`_door` `tools`, the server's
  stamp) is a worker's own write whatever `kind` or label it carries: the
  door-row and handed-prompt exemptions of the D303/D342 retirement read
  only rows that did not come through the tools (flat-store.ts)
- `npm run dogfood:census -- --codex <rollout.jsonl>` counts a Codex
  rollout (D409, `parseCodexRollout`): a direct call by its `call_id`, a
  code-mode script's call by the id of the transcript's record of the
  completed call (`item_completed`), and a call with no such record by
  inference (session, tool, input text, a row whose id the transcript names
  nowhere), saying how many of each and why
- The capture census (`npm run dogfood:census`) reads a workflow's subagents'
  transcripts too, and looks for a call retention moved out in the archives
  the store's own tombstones name (D1874): `archived` is observed,
  `archive-gone` (an archive that cannot be read) is inferred. Never count a
  call archived because its session has a tombstone: only the archive's own
  entry with the id says so
- The ticket door writes a worker's first moment and a re-run's message
  as the worker's capture (`source` auto-capture, in its own session), so
  the valve reaches them; what a run printed is not a row; its
  summary row is agent-authored, and a summary naming its run is a run
  row (`RUN_ROW_KINDS`), never deduplicated by its text. Never let a
  door row count as the worker's own write: a damaged ticket's worker is
  retired `invalid` when its first row of its own lands
  (`DOOR_ROW_KINDS` in flat-store.ts)
- A worker's lane is its whole session; the door hands the session to the
  worker in `TREECONTEXT_WORKER_SESSION` and `serve` stamps tool rows into
  it, but only through `trustedWorkerLane`: the registration there must be
  the one the ticket in the same environment describes. Never honour the
  variable alone. A server holding a ticket and a lane its store holds no
  registration for at all (the door registered the worker in another
  store) stamps the ticket's claim (`ticketClaimOf`, D424): the session
  the door named, the ticket's role as writer, `_writer_src`
  `ticket-claim`, never `declared` and never the beacon's session; it
  writes no registration, and a server whose own client session the pid
  rung reads keeps that. The door spawns a worker as its own process group and
  signals the group; any exit of the worker by a signal, whoever sent it,
  ends what is left of the group, SIGTERM then SIGKILL after the grace, by
  its number only while `reapedGroupIsOurs` (D393). After the run settles
  the worker's stderr is still handed on, unref'd, never closed (D397).
  Nothing writes a self registration's `stopped_at` (D396). A door that cannot write the store at a worker's exit records
  nothing and leaves the leg for the phantom pass: never retry that
  write, never guess an exit moment
- A staged tool call carries the client's `tool_use_id`, and a failed
  call's `outcome` or the batch's `captured_from` (staging columns,
  migration 034). Only a call's own successful event is echo evidence: the
  drain's heals, the status publisher, the stop hook's settle and the
  staged cap-refusal read all skip a row with either mark (D400, D401). A
  hook meeting a store below 034 drops the three columns (the tier walk)
  and the batch adds nothing there. The three keys are capture marks read
  from those staging columns, never trusted from node metadata: a
  `treecontext_insert` caller may put any of them on a note (an `outcome`
  is an ordinary word), so no gate reads them off a node, and the capture
  census counts an id only on a captured tool row (`auto-capture` with a
  `tool_name`). A failed call's drained row is the `error` exit class
  whatever its text; a batch row has no class and opens or resolves no
  error
- A call's exit class is the client's word where the client's own event
  stated how it ended (D404): `outcome` (a failure, D400) or staging's
  `stated_by` (a success, migration 036), and the text (`classifyExit`)
  otherwise; the entry says which (`exit_by`). `stated_by` is set only by
  a hook whose command names a client in `CLIENTS_STATING_OUTCOME`
  (hooks/hook-client.ts), never from the payload: Codex's payloads are
  Claude-shaped. It is never an `outcome` value, since `outcome IS NULL`
  is what the own-echo gate, the stop hook's settle and the staged
  cap-refusal read take for a call's own successful event. A client joins
  that set only on a recording showing its failed calls arrive by an event
  of their own. Every hook command install writes for Claude Code ends in
  `--client claude-code`; a reader that grades a command's path strips it
  (`withoutClientArg`)
- A process id means something only in its numbering of processes (D403):
  a worker's registration records its pid namespace (`proc_ns`, and `ns` on
  each of `processes`), read by the door from its own
  (`numberingToRecord`: `pid:[unread]` where a Linux door has no /proc),
  the id being the one its spawn returned there. /proc need not be the
  reader's numbering's (a sandbox that keeps the machine's /proc): the
  probe reads an id's start through the /proc entry in its own numbering
  (`procEntryOf`), never `/proc/<id>` blindly. The phantom pass judges a
  worker by the reader's own table only where the two numberings match;
  never "fix" a cross-numbering read by probing the reader's table. Only a
  reader that sees every numbering (`seesEveryNumbering`: the machine's
  own, with its /proc) takes "not seen" for a sandbox's end; a process it
  may not read keeps the worker live when its `NSpid` id and its start
  match the worker's. Any error leaves a gone worker live, never retires a
  live one. A registration with no numbering is an earlier build's, judged
  as before only by a reader in the machine's own numbering
  (`MACHINE_PID_NAMESPACE`). `retireLeg` sets a phantom right at its
  door's moment and keeps `noticed_at`/`noticed_by`; it never ends an
  ended leg again; a re-run makes a phantom live again, and a damaged
  ticket's phantom is set to invalid by its first own row. A Linux reader
  that cannot read its own numbering judges no worker. Each process records
  the time namespace its start was read in (`tns` on `processes`): starts
  compare only within one (/proc shifts a start by the READER's time
  namespace); otherwise existence alone judges. `seesEveryNumbering` is
  also "no" under a `hidepid` /proc. `exit_by` is the drain's mark: the
  insert tool drops a caller's copy, and on a row a caller labels
  `auto-capture` it drops the capture marks too (`outcome`,
  `captured_from`, `tool_use_id`, `exit_type`, `stated_by`); the trail pane
  counts the client's word only on a captured tool row
- Platform events still stage (hook → staging → drain). The hooks door
  is the one place a hook writes journal rows directly: a leg's own rows
  (registration, the run's open, first moment, send-back, summary),
  through the library via `hook-store.ts`, in one transaction with the
  registration fact they belong to; never a migration, never at another
  schema than this build's (that, too, is recorded as a gap). What a
  hook cannot write goes to the gap ledger, never silently away (D314)
- The hooks door reads a role's briefs from the session's resolved
  namespace only; every namespace only when it does not resolve (the
  multi-agent story is namespaces of one store)
- A background Agent launch (`status: "async_launched"`) carries no
  pointer: its return is the platform's task notification
- A leg's key asks for a checkpoint at its stop only when it is the leg's
  own or declared, never inferred (D326); the stop hook settles it from
  the leg's own staged echoes first, the drain's rule, so the race with
  the drain cannot decide
- A `claude -p` child's captured rows land in its worker's lane at the
  drain (`workerLaneOf`: its own session, or the lane `client_sessions`
  links); the echo heals skip them, the lane's stamp being exact
- The retention valve reads a row's *kind* as well as its label
  (`isProtected` in `src/flat-store.ts`, `isRunAuthored` in
  `src/run-kinds.ts`): a run's own rows and a `subagent-summary` that names
  its run are never evicted or demoted although the drain labels a
  SubagentStop report `auto-capture`; a plain subagent's summary (no run)
  stays capture, as before. A leg's `first-moment` and `send-back` rows are
  the door's capture, evicted with their session and demoted in the
  tool-bulk class (`isDoorCapture`), not with user text, whatever `role`
  they carry
- Which column a row's words are indexed in is decided once, at its insert
  (`attributeColumn`), and stored in `nodes.index_col`; a shrink or an update
  keeps it. A new kind of row the store or a client writes needs its place
  there. A kind alone makes no summary and no notice: read the door that
  wrote the row (`writtenThrough`, through every import), since a note may
  name any kind and the insert tool stamped no door before beta.3. An old
  unmarked delivery is recognised only by reading its text whole, which
  migration 056 alone does (an import or a merge files one as the
  developer's again, D1827): never stamp a kind on it (D1570), and never
  take the column for whose words they are outside `isDeliveryRow`. Over
  the byte budget the classes are tool bulk, deliveries, conversation
  (`demoteOverBudget`, D1826)
- The curated unique index is partial: `dedup_class = 'curated'` outside
  handoff lanes (`CURATED_INDEX_WHERE`). Inside a handoff lane identity
  decides, not content; any rebuild must reuse the shared DDL. A
  ticket-door worker's curated row is `worker_curated`, unique by its
  session (`WORKER_INDEX_DDL`, migration 033, D391): the class is read
  from the store's own worker stamp (`isWorkerLaneStamp`), never a caller's
- A pointer supersession through the tools under a writer stamp that is
  not exact (`provisional`, `ambiguous`) is held, never sorted by the
  provisional lane: the named targets go to `_supersedes_pending` and a
  bookmark's D241 candidates to `_bookmark_retire_pending`, and nothing is
  retired at insert. The echo heal (step 4) applies them for the writer
  the echo names, recording a truly foreign target as referenced, and
  deletes both keys; a row whose echo never drains keeps them, and status
  lists it under `pending_supersessions` (D420), in the lane of the
  entry, of its session's placement or of a target, another checkout's
  row named by its lane alone. Step 5: when its echo settles a live
  bookmark's stamp it applies D241 in its lane against the session's live
  bookmarks whose stamps are exact (retiring earlier ones, or retired by a
  newer one); a bookmark whose stamp is not exact yet is never acted for or
  against, so the result does not depend on which echo drains first.
  `concurrent` still applies at once. Never fill the pending
  targets from the insert-time stamp's lane
- A session told by the call's record (`_cc_session_src` `call`) is for that
  one call: never cache it, never let it outrank `explicit` or `pid`, and
  never add it to the sources an echo may not touch (store.ts
  `computeEchoHeal`: `kept-exact` is `explicit` and `pid` alone). The drain
  runs the session heal before the writer heal (D1814): the writer heal
  refuses a row of another session, and must; never relax that for a guessed
  row, or one window's bookmark retires another's. After the session heal the
  session the insert acted under is `_cc_session_prev`: read the insert-time
  lane through `displacedSessionOf`. A row so displaced takes `_worktree` and
  `_branch` from the echo's own registration, and where the registry does not
  hold that session it ends `unregistered`, never `main` (D1822); the insert tool drops a caller's copy of
  it and its kin (`STORE_SESSION_KEYS`). A test of a server on Windows sets
  `clientPlatform: 'win32'` and gives its calls records; the real wrappers
  run in `tests/session-through-wrappers.test.ts` alone
- A curated dedup hit arms the insert's pointer tags on the survivor only
  in the survivor's own lane (`laneOfRow`), and its echo heals the survivor
  only from that lane (D391); the reply names the survivor's writer and
  lane, never the caller's stamp
- A pointer's lane is the registry's placement of its session first
  (`placementsOf`, read once per call), the writer stamp only where the
  registry places the session nowhere (D379, `laneOfRow`). A row with no
  stamp is main's only when the registry never held its session (the
  pre-stamp era); one whose session it holds but places in no checkout
  (a ticket-door worker's) is "writer unknown", never main's. Never decide
  a lane from `_writer` alone: a library row with no stamp in a worktree's
  session is the worktree's. The search's own-chapter seat reads the same
  lane; the search's scope does not
- A `metadata_filter` `session_id` naming a registered worker's lane is read by
  `nodes.session_key` (D1933, `workerLaneNamed` in flat-store.ts): the worker's
  own writes carry `_cc_session_id`, its captured rows `session_id`. Never for
  another session: that changes recorded searches and needs a ruling
- A session-start event that names an `agent_id` is a subagent's compaction,
  never the session's start (D1881, `isSubagentsStart`): no registration,
  marker, packet, told-once line or recovery note, live and at the held
  start's replay. `agent_type` alone is no sign (`--agent` sets it on the
  session's own). The reminder script reads the same sign on its stdin
  (D1882): its Windows pattern holds no quote, since one would change how
  cmd reads the rest of the line
- A `compact` start registers a registered session in another checkout only
  where `clientKeepsSessionIn` says so (D1884, git-self.ts): the folder of
  `transcript_path` named for a directory from the event's own up to its
  checkout's top, compared whole, never by prefix (a worktree's folder name
  begins with the main checkout's), or where the registered checkout is gone
  (`checkoutStands`: no `.git` at its top; the client goes on elsewhere when
  a session's worktree is removed, its transcript left behind). The folder does not follow the client into
  a worktree a `WorktreeCreate` hook made: that session stays registered where
  it started until a start inside the worktree, a known limit. Never place a Claude Code session by a
  compaction's `cwd` alone; every other source registers where it is, and so
  does a compaction on Codex CLI, whose `cwd` is the session's own
- A recovery snapshot is claimed only by a session of the lane it was
  written for, and its row is written in the claiming session (D375,
  `recovery-snapshot.ts`); a snapshot whose session the registry does not
  hold is claimed by no one
- What a search's reply names beside its hits is given to a search that ran
  in a checkout's lane alone (D1929). A test of it searches for a word the
  page does not hold: a recording's developer usually typed the phrase its
  subagents echo, so the page holds it whole and no lane is named. Never add
  a count of matching entries: a search's words are joined with OR, so it
  counts nearly everything (D1925)
- A search by a session's own agent placed in a checkout is scoped to its
  lane (`QueryOptions.lane`, read from the registry, D374); the lane's
  one-hop reach is read once per search and shared by the hits and every
  window. A scoped relevance page of two or more keeps its last place,
  never the first by rule, for the newest of the lane's own live pointers
  that is not a bookmark and that the search matched, whatever other
  pointer the page holds (`seatOrder` in flat-store.ts, `seatLast` in
  search-page.ts; D1776, D1777): the
  searching session's own /clear chain's first (`QueryOptions.laneSession`,
  named by the query tool), else the lane's. Never pick it by rank, and
  look past the candidate pool for every pointer preferred to the one the
  pool holds. A worker of the ticket door, a caller that cannot be told
  apart (D240) and an unplaced caller search the whole store, the reply's
  `scope` saying which
- Antigravity CLI's hook commands are `tc-agy <Event> --client agy`: the
  event comes from the command, since agy's PreInvocation and PostInvocation
  payloads carry the same keys, and every answer is `{}`: `tc-agy` runs node
  as a child, never through exec, lets nothing it prints through, and prints
  `{}` and exits 0 whatever node does (missing, too old, a CLI that throws).
  An agy call's account (`agy-call`) carries its step under a staging-only
  `tool_use_id` (`agy-step:<n>`), never copied to an entry; one no event
  settles is journaled by the purge (`resolveAbandonedAccounts`,
  `AGY_NO_END_LINE`). A gap-ledger record carries the client its hook named,
  and the drain files an agy gap row as it files agy's captured rows (a
  worker's lane, else `unregistered`). One invariant, read in one place
  (`agyHooksPresent`): treecontext's named hook is in agy's hooks file if and
  only if agy's entry serves in capture mode; `enabled: false` is present
  (the developer's off). Install never re-serialises agy's hooks file (text
  edits, json-text-edit.ts) and never writes or reads a workspace's
  `.agents/hooks.json`. Staging's `client` (migration 037) is set only by a
  hook whose command names a client in `CLIENTS_REGISTERING_NO_SELF`, and the
  drain stamps such a row outside a worker's lane `_writer_src`
  `unregistered` (writer unknown, D421); never read it off a node. A call's
  output is read from agy's transcript at the PostInvocation after its
  PostToolUse (D415), its moment the PostToolUse's; never at the PostToolUse
- Every reply the handlers of `treecontext_query`, `_status` and `_export`
  make says what it holds of the fence (D1623, D1871): `closedReply` for a
  refusal or a warning that shows no entry, `readError` for an error, a
  computed word where it shows entries, and no word where a ruling gives
  none (a key lookup, a lane list, a run's export, a session read, a file
  written). The list is `SITES` in tests/tool-words.test.ts, held against
  the source: a new reply fails it until it has a row, with its reason. An
  argument the SDK refuses for its type or value reaches no handler: plain
  text, no word, its record held. Never mark closed a reply that can hold an
  entry's text or an error of the language (`quotesNoEntry`): the journal
  then shows it to every reader
- Antigravity CLI journals a treecontext call as `call_mcp_tool`, the tool
  named on the `ToolName:` line of its Input, last of its arguments, so past
  the Input's preview it is in the full tail alone (`echo-index.ts`
  `agyInputOf`). Its output begins with two lines agy writes itself
  (`Created At:`, `Completed At:`): a reader of a reply steps over exactly
  those, in an agy row alone (`replyTopOf`, D1793), and its index boundary is
  `agyIndexBoundary`'s (D1792, D1795), any doubt ending at the first line. An
  agy call retention has shortened has lost that name with its tail: the echo
  heal never judges one again (`skipShortenedAgy`), the migrations do, once. A
  test of an agy echo builds its output with `agyMcpResult` (standins.ts),
  never from the bare reply
- A hook takes its client from the command install wrote (`--client
  claude-code`, `--client codex`; hooks/hook-client.ts), never from the
  payload: Codex's payloads are Claude-shaped. Only a client whose events
  state how a call ended is in `CLIENTS_STATING_OUTCOME`; Codex is not, so
  a Codex call is classed by its text
- Codex's `PreToolUse` is staged with `captured_from` `pre-tool-use` and
  the drain writes no entry from it; only a turn's end turns an account with
  no other staged row for its call id into a `no-result` entry, and the
  purge of processed staging one whose turn never ended into a
  `no-turn-end` entry (unless a node or a gap-ledger line names the call).
  Never let a `pre-tool-use` row count as a call's own event (the gates that
  read `outcome IS NULL AND captured_from IS NULL` already skip it), or as an
  entry (`countSessionEntries`). Both entries are staged at the call's own
  moment (its account's timestamp), never the turn end's or the purge's:
  `ingested_at` says when they were written
- A call is one call to every reader. When its own result, or a capture-gap
  row naming it (`gap_tool_use_id`), lands after its `no-result` or
  `no-turn-end` entry, that entry is never deleted (it was true when
  written) but marked `resolved_by` the entry that resolved it (with
  `resolved_at`, `resolved_how`), by the drain (call-resolution.ts). Read
  the mark only on a captured tool row carrying one of those marks
  (`resolvedCallEntrySql`). The entry counts drop a resolved one; the census
  counts calls by id; exits are counted from the resolver alone (a no-result
  entry has no class); search shows both, the resolved one carrying
  `resolved_by` as a superseded pointer carries `superseded_by`
- Whether Codex loads `~/.codex/hooks.json` is Codex's own verdict, read
  from its app server's `hooks/list` before install writes and again after
  (`installCodexHooks`, each read bounded by
  `CODEX_INSTALL_PROBE_TIMEOUT_MS`, one line said when a read passes
  `CODEX_WAIT_NOTICE_MS`, none started in a dry run), asked from an empty
  temporary directory (`neutralDirectory`), never the developer's project:
  a project's own settings must not decide capture for every project. A
  file it does not load is left byte for byte, its words quoted; a file it
  stops loading after the write is put back byte for byte, and a put-back
  that fails is said with the original text saved beside the file or under
  `~/.treecontext`, and fails the run. Never hand-write Codex's grammar
  into install: its own check (`codexPlacementError`) judges only the top
  level, `hooks` and the nine events it writes, and must stay total over
  every JSON value. Doctor asks from the project it reports on, and reads
  only what Codex says of the user's file as treecontext's
  (`codexVerdictOf`: the `sourcePath`, and warnings naming that file)
- One invariant, one reading (D386, D406): treecontext's hooks are in
  Codex's hooks file if and only if Codex's entry serves in capture mode,
  since hooks that are written can run and only a capture-mode server
  drains what they stage. The reading is `codexHooksPresent` (a file that
  does not parse holds none that run: Codex loads none of it, and D406
  keeps the entry tools-only there), the `present` of every Codex hooks
  step, and `captureHooksInstalled` for doctor's mode check. A file
  Codex loads but lists fewer of treecontext's hooks from (hooks off, a
  managed policy) keeps the block and the capture-mode entry, said as
  "Codex runs none now" with what turns them on, never as capture running.
  Uninstall takes Codex's hooks back first: where they remain, the entry
  stays in capture mode and the scripts they run stay, and the run fails
- A gate that asks whether a call already has an entry (the turn end's
  no-result staging, the purge's no-turn-end) or a resolution of a call's
  earlier entry reads only rows the capture pipeline wrote, in the call's
  own client session (`ownCallRowSql`, `callSessionSql`: a worker's rows
  keep the client session as `_client_session_id`): a captured tool row
  (`auto-capture`, a `tool_name`, its `tool_use_id`) or the drain's
  capture-gap row (`gap_tool_use_id`), never a merge's copy or a handoff
  lane's. The insert tool drops a caller's `gap_tool_use_id`,
  `resolved_by`, `resolved_at` and `resolved_how` on every row
  (`DRAIN_CALL_KEYS`); the gap ledger is read by session and id
  (`ledgeredCallKey`)
- Install never re-serialises Codex's hooks file: its change is text edits
  (`codexHooksTextFor`, json-text-edit.ts) that keep every byte of the
  developer's parts, numbers past 2^53, escapes, spacing and key order
  included, so each of their hooks keeps the text, and the hash, Codex's
  trust is keyed to; a change edits cannot make is a refusal, byte for byte.
  Codex's `config.toml` is refused before anything of Codex's is written,
  at install and at uninstall, where it may not be written, and a symlinked
  one is written through to its target, its mode kept
  (`writeTomlKeepingBackup`). Everything install writes for Codex lives in
  `codexDir()` (CODEX_HOME), never a hard-coded `~/.codex`
- A take-back (uninstall, a tools-only install) takes out exactly the
  commands install's record names where it has one (`takenBackByRecord`);
  recognition by a command's shape is only for a file no record names, and
  is said in the output. Install's convergence and doctor still know an
  earlier build's commands beside a record (D406's reinstall). Codex's own
  reading is asked before and after a take-back too: one that leaves Codex
  unable to load a file it loaded is put back. After install's write, an
  error from Codex's `hooks/list` where it answered before is a rejection
  (the file is put back), never "unknown". A hooks file the developer broke
  after install keeps uninstall incomplete: the entry stays draining and
  the run says what is left (`leftInText`). Install's record lists every
  hooks file it wired (`codexWired`); uninstall and doctor name another
  CODEX_HOME's and never touch it
- An imported row (a `handoff:` lane) or a merge's copy (`_merge_label`)
  never answers a capture gate, the drain's "already written" read or the
  exit counts (`ownLaneRowSql`, `CAPTURED_TOOL_ROW`), and the import keeps
  the sender's capture marks and `_client_session_id` under
  `_handoff_claims` (HANDOFF_CLAIM_KEYS); the insert tool drops a caller's
  `_client_session_id`
- The insert tool drops a caller's `source` where it is one only the store
  writes (`STORE_ONLY_SOURCES`: `capture-gap`, `recovery-snapshot`), saying so
  (`source_ignored`), and `gap_id` on every row: the drain's "already
  written" read of a dropped event, doctor's count of holes and the recovery
  row's dedup read only the store's own rows. A call's exit class is
  counted only on a captured tool row (`CAPTURED_TOOL_ROW` in flat-store.ts)
- `~/.codex/hooks.json` is resolved with lstat and readlink
  (`codexHooksTarget`), never `existsSync`: a symlink is written through to
  where it resolves (created there when its directory exists), never
  replaced; one that resolves nowhere writable is a refusal. Uninstall never
  deletes a link: it deletes only a regular file install's record says it
  created, and a take-back the file refuses fails the uninstall (the hooks
  remain and still run)
- Install never writes Codex's trust records (`[hooks.state]` in
  `config.toml`) and never computes Codex's hash; doctor reads trust from
  Codex's app server. A reinstall that changes nothing must leave
  `~/.codex/hooks.json` byte for byte, since any change to a hook's place
  or text makes Codex distrust it
- Install writes a file only where its bytes change (`atomicWrite` compares,
  `writeOwnScript` for the launcher and the hook scripts, D1858) and replaces
  it by one rename: a hook may be starting while install runs, so never write
  one of these in place, and never unlink first, on Windows neither
  (`renameOver`, src/server/rename-over.ts, D1932). A new
  write of install's goes through them and reports `unchanged` where they say
  nothing was written. A file install writes whole goes
  through `keepEditedCopy` first (D1762, D1890), which keeps a copy of one
  the developer edited and of one install's record does not name; where it
  throws no copy could be made, and the file is never replaced (D1892)
- Every read of a settings file's hooks goes through `hookEntries`, and every
  removal through `stripOwnedHooks` (D1853): a developer's file holds null
  groups, groups with no `hooks` list and entries with no command. Whose a
  command is is `hookOwnership`'s answer alone (D1854), never a prefix's: a
  hook that is not treecontext's is never removed, changed or moved, whatever
  its name or command says (D1877, the owner's); a file that lists hooks with
  no groups (Cursor's, Copilot's) goes through `stripOwnedFlatHooks`, by the
  same answer (D1878); a reinstall compares treecontext's part of the file
  (`ownedHookView`) and writes nothing where that is right (D1879). Which
  script a command is for, whatever home it was written under, is
  `namesHookScript`'s and `namesScript`'s, for doctor's rows (D1856): never
  `includes('tc-...')`.
  Antigravity CLI's hooks file is keyed by hook name, one level above the
  events: read it with `agyHookCommands`, never `hookEntries`
