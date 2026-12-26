/**
 * Agent-facing instruction strings sent on MCP handshake.
 *
 * One instruction set is served: INSTRUCTIONS_BRIEF_LEXICAL (~25 lines),
 * brief by design. The brevity is measured, not aesthetic: the t10
 * activation eval (420 episodes) showed the brief variant winning
 * activation-all and status-first rates while the verbose variant
 * actively SUPPRESSED memory-necessary activation (55% vs 100%) and blew
 * Claude Code's 2KB instruction cap. The tree-era variants
 * (INSTRUCTIONS_BRIEF / INSTRUCTIONS_VERBOSE) were deleted with the tree
 * backend (deletion phase, 2026-07-25). Prose here has behavioral
 * consequences and gets measured, not assumed
 * (journal-agent-surface.feature).
 */
import { KEY_LOOKUP_PARAM, LAST_SIZES_SHOWN } from '../key-lookup.js'
import { ORIENTATION_QUERY } from '../orientation-query.js'

/**
 * TRIGGER_CORE — the canonical session-start orientation protocol.
 *
 * Single source of truth for the protocol that every instruction channel
 * (server instructions, SessionStart hook reminder, AGENTS.md managed
 * block, skills) must state: the tool order and the gate phrase. Channels
 * word the steps with channel-appropriate framing — full text-level
 * unification is deliberately rejected because the channels legitimately
 * differ in framing. What must not drift is the protocol itself. The drift test
 * (tests/server/instructions-drift.test.ts) asserts each channel mentions
 * these tools in this order before any other treecontext tool and
 * contains the gate phrase; reorder or extend the steps here and the
 * test forces every channel to follow.
 */
export const TRIGGER_CORE = {
  // 1. orientation panel → 2. fetch resume pointers → 3. broad recall
  steps: [
    'treecontext_status',
    'treecontext_export',
    'treecontext_query',
  ],
  gate: 'Only then',
} as const

/**
 * Body of the treecontext-reference skill (Claude Code personal skill,
 * installed at ~/.claude/skills/treecontext-reference/SKILL.md). Carries
 * the deferred reference bulk that was deliberately removed from the
 * always-on instruction channels. States the
 * TRIGGER_CORE protocol first, so it is enforced by the same drift test
 * as the other channels.
 */
export const SKILL_REFERENCE_NAME = 'treecontext-reference'

export const SKILL_REFERENCE_DESCRIPTION =
  'Reference for treecontext working-memory usage: search and role '
  + 'weights, temporal queries (time ranges, chronological ordering), '
  + 'conversation windows, attaching media files, resume-pointer '
  + 'supersession, and the checkpoint protocol (bookmarks, chapter '
  + 'summaries, the first reply after /clear, handoff, doctor). Use when '
  + 'deciding how to query project memory or recording decisions.'

export const SKILL_REFERENCE_BODY: string = [
  '# Treecontext reference',
  '',
  '## Session start protocol',
  '1. treecontext_status — check resume_pointers.',
  '   Fetch each resume pointer via treecontext_export(node_id).',
  `2. treecontext_query("${ORIENTATION_QUERY}") recovers the thread around the resume pointers status found.`,
  'Only then respond to the user.',
  '',
  '## Search (treecontext_query)',
  'Ranking is BM25 over role-weighted text, in this order: the developer\'s',
  'directives and the curated notes first (user 1.0, note 1.0), assistant',
  'prose and captured tool output below them (assistant 0.25, tool 0.1). A',
  'subagent\'s summary weighs as assistant; a report the client delivered',
  'into the conversation, and the journal\'s own notices, as tool. A',
  'lower weight never hides a row; it ranks it below an equal match. Your own',
  'treecontext calls, captured as echoes, are found by their tool name (a',
  'delete, merge or clear echo also by what it was given, an import echo by',
  'its label), never by the results they returned or the note they inserted.',
  'role_weights tunes the weights per query;',
  'conversation_window returns the entries around each hit, with the',
  'nearest preceding turn the developer typed as anchor. Recency fusion is on by',
  'default at this surface (recency_weight 0.25) for relevance-ordered',
  'queries: broad orientation queries like "what was I working on" favor the',
  'latest thread over stale lexical twins. Adaptive queries and chronological',
  'sorts get none unless you pass it. Pass recency_weight: 0 for pure lexical',
  'ranking (the library default). It leaves already-fresh results nearly',
  'unchanged. adaptive: true lets',
  'the score distribution set the result count (top_k becomes a budget).',
  'On a tight reading budget prefer conversation_window: 0 with a higher',
  'top_k — hits beat neighbors when every char displaces a hit.',
  'Old journaled calls may show tree-era params (retrieval_mode,',
  'expansion_budget, dense_weight …) — dropped 2026-07-27; do not copy',
  'them (harmless if passed: the server ignores unknown params).',
  '',
  '## Temporal queries',
  'time_range chooses the period a search looks in. sort_by only puts the',
  'top_k strongest matches in order of time: alone, it can miss a newer,',
  'weaker match.',
  '- "what was I working on recently" → time_range: { after: <period_start_ts> } + sort_by: "reverse_chronological"',
  '- "show the history of X" → query X + sort_by: "chronological"',
  '- "entries from last session" → time_range: { after: <session_start_ts> }',
  'Timestamps are Unix seconds. Combine time_range with sort_by for narratives.',
  '',
  '## Media attachments',
  'When the user attaches a file (image, audio, PDF, etc.), insert a node with',
  'media_ref so it is findable later. Use the file path as uri, set mime_type,',
  'and write a brief text description as the node content.',
  '',
  '## What to write manually (treecontext_insert)',
  'The hooks capture the *what*. You record the *why*:',
  '- Decisions and reasoning ("chose X over Y because Z")',
  '- Plans and next steps',
  '- Rejected alternatives and dead ends',
  '- Constraints the user stated',
  '- Synthesized findings from research/debugging',
  'Write at natural breaks: decision reached, subtask complete, direction',
  'changed. Burst-write before rate limits or context pressure.',
  '',
  '## Resume-pointer lifecycle',
  'Tag plans/next-steps with metadata.next_session = true so future sessions',
  'find them. When a new plan or close-out replaces an earlier one, pass',
  'supersedes: [old_node_ids] so the stale pointer flags are cleared.',
  '',
  '## Checkpoints (long form)',
  'Two kinds of checkpoint, distinguishable everywhere:',
  '- Bookmark — automatic, cheap, low in signal. At a turn end the stop hook',
  '  asks for one once the configured interval has passed (rounds or',
  '  minutes). Answer with treecontext_insert: a short "at: <where I am>;',
  '  next: <next step>" note with metadata.kind = "bookmark". If the write',
  '  fails, say so once and carry on: a bookmark never blocks the developer.',
  '- Chapter summary — deliberate, high in signal, written when the developer',
  '  says "checkpoint". Insert a curated summary (plan, decisions, state,',
  '  next step) with metadata.next_session = true and supersedes:',
  '  [the previous chapter\'s id], so only the newest chapter stays a resume',
  '  pointer. Then suggest that this is a good moment to /clear —',
  '  treecontext cannot clear for the developer; only they can type it.',
  'Status labels each pointer by its kind: give a ruling or a constraint its',
  'own `kind`, such as "decision".',
  '',
  '## After a /clear',
  'The session-start hook hands you a re-orientation packet: the newest',
  'live resume pointer that is not a bookmark, with its age and who refers',
  'to it (the chapter summary, or a decision or constraint tagged for the',
  'next session where that is newer: the older chapter summary is then not',
  'in the packet, and status lists it), or your own plan where another',
  'session replaced it, the next line naming what did; the newest bookmark',
  'with its age and the count of entries between the two, the workflow',
  'runs still open in this session\'s chain, the newest developer turns',
  'since the newer of that pointer and the bookmark (first lines, with the',
  'omitted count), the newest',
  'messages other Claude sessions sent yours, under "Messages from other',
  'sessions and teammates (not the developer)", and a one-line',
  'reminder of how to leave a chapter summary. Open your first',
  'reply by showing that packet to the developer as is, in order, before',
  'anything else; fetch any entry it names with treecontext_export(node_id).',
  '',
  '## Handoff to a teammate',
  '1. Export to a file in the repository: treecontext_export with path',
  '   (e.g. "handoffs/login-plan.json"). The server writes the file; only its',
  '   name and the counts come back. By default it carries the chapter',
  '   summaries, any other note tagged next_session but a bookmark, and',
  '   the subagent summaries, except those of workflow',
  '   subagents that worked under no brief: each workflow run gets one line',
  '   and the reply says how many were left out (export the run with run to',
  '   carry them). Form "whole" exports the whole',
  '   journal only when the developer chooses it — captured tool output can',
  '   hold secrets, tokens and keys, so the first call only warns, and',
  '   secrets_acknowledged: true writes. Paths outside the project are refused.',
  '2. Commit the file. Its head says who exported it, when, from which',
  '   project, what it holds, and the one step that imports it.',
  '3. The teammate pulls and imports it with treecontext_import and the same',
  '   path (or `treecontext import <path>` in a shell).',
  '',
  '## Subagents, worktrees and writers',
  'An entry a tool writes carries its writer, stamped by the store: "main"',
  'for the main checkout\'s own agent, "worktree:<name>" in a git worktree,',
  'the subagent\'s role (e.g. "tester") for a subagent; a subagent\'s',
  'captured turns carry its role, the main agent\'s captured turns none. A',
  'row\'s lane is the checkout its session ran in, read from the registry;',
  'the stamp decides only where no checkout places the session. So read a',
  'lane with treecontext_export and writer, never a _writer filter.',
  'treecontext_insert says the writer back as writer and writer_src: "call"',
  '(on Claude Code, the call\'s own record named the agent that made it:',
  'exact, at the call), and where no record told it: "self",',
  '"provisional" (one subagent live and the main agent waiting on it),',
  '"concurrent" (a subagent live but the main agent active beside it —',
  'stamped as the main agent\'s), "ambiguous" (several live;',
  'writer_candidates lists them), "declared" (a headless worker, the role',
  'its ticket names), "unregistered" (no hook placed the session: writer',
  'null, shown as "writer unknown"). writer_note',
  'explains. The call\'s own echo makes the writer exact when it is',
  'captured ("echo"); until then a wrong guess acts in its guessed lane',
  'and the drain undoes it. On a dedup hit nothing new lands: writer and',
  'lane are the surviving row\'s, landed is false, and dedup_note says so.',
  'A subagent can answer another writer\'s pointer',
  'but never retire it: the supersession becomes a reference.',
  '- A subagent\'s search (treecontext_query) covers its role\'s earlier',
  '  trail and the plan it was spawned under when the store can tell it',
  '  apart: on Claude Code from the call\'s own record, whatever else is',
  '  running; where no record names the caller, only while one subagent is',
  '  the only live one and the main agent waits on it; otherwise the',
  '  whole store. scope: "all" widens it; the reply\'s scope says which',
  '  search ran, and why.',
  '- A subagent\'s whole trail: treecontext_export with writer: "tester"',
  '  (or its agent id, "main", "worktree:<name>"), oldest first; a capped',
  '  trail states omitted. The call that handed its report back is a preview',
  '  where the lane\'s summary in the same reply holds the same report whole.',
  '- When a subagent finishes, its last message (or the reply it handed',
  '  back through SubagentHandback or StructuredOutput) is kept as its',
  '  summary (kind "subagent-summary"), found by search. What the client',
  '  writes by itself (a guessed next prompt, a side answer, a synopsis) is',
  '  kept as kind "client-side-call", writer "claude-code", and fenced: a',
  '  search finds it only when metadata_filter names that kind; export',
  '  reads it by its id or with writer: "claude-code". Each such entry',
  '  returned says the developer did not type it. The fence covers',
  '  treecontext\'s own tools and the journal\'s echoes of their calls: the',
  '  echo of a read that names it, on Claude Code, Codex CLI and',
  '  Antigravity CLI, is shown to a later search with the reply held back.',
  '  The echo of an import is shown as stored only when the server read',
  '  the file at path itself and path was the file\'s own name, no ./ or',
  '  .. (its reply says from_file: true); any other import echo shows its',
  '  tool line and a line saying why.',
  '  A file you read with another tool (a whole export\'s file, a reply',
  '  the server saved to a file, the store itself, a copy of one) is',
  '  journaled like any file and found by a default search; holding such',
  '  a read by the path it names is best effort only. The client\'s',
  '  summary at a compaction (kind "compaction-summary") is found by',
  '  search, each hit a preview saying it was the plan then, not an',
  '  instruction now. A subagent\'s or a worker\'s is in its own lane.',
  '- Brief a worktree or a subagent role with an entry whose',
  '  metadata.brief_for names it: a session starting in that worktree is',
  '  handed it; that role\'s search finds it.',
  '- Every session is a lane: "main" in the main checkout,',
  '  "worktree:<name>" in a git worktree, a role for a subagent. In the',
  '  main checkout or a worktree, treecontext_status lists your own lane\'s',
  '  pointers and your default search covers your own lane: what ran in',
  '  this checkout, your helpers\' reports (a subagent\'s summary, a',
  '  worker\'s return) and the handoffs imported here, never a helper\'s',
  '  tool calls. Each reply says so; status and the fresh start also count',
  '  the other lanes and name the most recent three. scope: "all" widens',
  '  either (status then lists each lane\'s newest pointer first, at most',
  '  20 in all). Status gives a pointer\'s label, lane, age, opening words',
  '  and what it replaced; its metadata is in its export. treecontext_export',
  '  with writer reads one lane\'s trail. A fresh start is handed your',
  '  lane\'s own newest live pointer that is not a bookmark, its bookmark if',
  '  that is newer or the only one, and the other lanes\' names,',
  '  each with its newest pointer\'s kind and age, never its text; after a restart your own session\'s newest live pointer',
  '  that is not a bookmark, else your lane\'s, is in the orientation',
  '  search\'s results when it shares a word with that search, not promised',
  '  first. A pointer labeled',
  '  "writer unknown" is its own lane, "writer unknown", never any',
  '  checkout\'s own: export it and read its metadata before trusting it. A headless',
  '  worker searches the whole store; its brief',
  '  and the key lookup feed it.',
  '',
  '## Runs: the key lookup',
  'When work runs as legs or workers under a run and keys, ask the store for',
  'the checkpoint to start from; never judge it from search hits.',
  `treecontext_query with ${KEY_LOOKUP_PARAM}: { run, key } returns the harness's own reply:`,
  'the checkpoint(s) in effect under the key with writer and number (two come',
  'back as two), a flag in words when the writer is not the checkpointer the',
  'brief named or it arrived by import, the pointer to the summary row of the',
  'leg that wrote it (or a line saying it left none), and the run\'s facts:',
  `legs run, keyless legs, checkpoints under the key, the run's age, the sizes`,
  `of the last ${LAST_SIZES_SHOWN}, each leg live or ended, a live leg with its start and last`,
  'write. The store judges none of it. Open or close a run with',
  'treecontext_insert, metadata.kind "run-open" or "run-close" and metadata.run;',
  'a close takes metadata.reason (else the content) and ends the run\'s briefs.',
  'To hand a run over, treecontext_export with run exports it as a unit: its',
  'skeleton by default (open and close, briefs, checkpoints, each leg\'s first',
  'moment and summary, the legs\' registrations; no captured tool output but',
  'the error-stream end a failed worker\'s summary holds, which the reply names), or',
  'form "whole" for every row of every leg, behind secrets_acknowledged.',
  'To run work as legs, brief the role first: treecontext_insert with',
  'metadata kind "brief", run, key, brief_for (the role) and checkpointer;',
  'a leg checkpoints with kind "checkpoint", run and key. treecontext\'s',
  'README, "Running work as legs", has the rest.',
  '',
  '## Dynamic workflows',
  'A Claude Code dynamic workflow is one run; each of its subagents is a lane',
  'of its own, its reply kept as its summary. The run opens at the launch and',
  'closes when the workflow finishes or its session ends: never close it',
  'with run-close (the insert is refused and changes nothing). Read a run',
  'with treecontext_export and run (lanes_page for the next 50 summaries);',
  'search it with treecontext_query and run; list the lanes that left no',
  'summary with list_lanes_with_no_summary; read one session\'s start and end',
  'with treecontext_export and session. After a /clear the packet names the',
  'runs still open; beside a workflow\'s result treecontext adds one line',
  'saying what the journal holds for it. treecontext\'s README, "Dynamic',
  'workflows", has the rest.',
  '',
  '## When something looks wrong',
  'If capture or recall looks wrong — entries missing, a search that should',
  'hit and does not, a packet that never arrives — run `treecontext doctor`',
  'before anything else. It names the broken link and the command that',
  'fixes it; `treecontext doctor --dump-logs` prints the recent debug logs.',
  '',
  '## Anti-patterns',
  '- Don\'t put project-scoped facts in global auto-memory. Each entry is',
  '  permanent context-window tax for every other project.',
  '- Don\'t rely on context compaction for recall. Compaction is lossy and',
  '  invalidates prompt caching. Treecontext is the alternative.',
].join('\n')


/** Lexical (FlatStore) handshake. The tree era's checkpoint/summarize
 *  MACHINERY does not exist on this backend — checkpoint_all is not even
 *  registered, and stale summaries are hardwired 0 — so nothing here names
 *  a tool the server lacks. The checkpoint PROTOCOL below is different in
 *  kind (D174): two kinds of note the agent writes with treecontext_insert,
 *  the bookmark the stop hook asks for and the chapter summary written on
 *  the developer's word, plus the /clear, handoff and doctor moves.
 *
 *  The card stays a card (D210): the whole text stays under 2500
 *  characters and under the reference platform's 2KB instruction cap,
 *  because the verbose variant measurably SUPPRESSED memory use (t10). The
 *  long form lives in SKILL_REFERENCE_BODY, which the text points to.
 *
 *  Two cards share one body (D382): every session's card opens with the
 *  session-start routine and the one line a worker of a run skips it by;
 *  a ticket-door worker's own server (trustedWorkerLane) opens the same
 *  body with WORKER_START_LINES instead, naming no routine. */

/** D382: the one line of every session's card a worker of a run skips the
 *  routine by. It names the worker's line and not the opening the
 *  instruction block quotes: the 2KB cap leaves this card no room for it. */
export const WORKER_SKIP_LINE = 'Skip this if your first message opens with treecontext naming you a worker or workflow subagent.'

const SESSION_START_LINES: readonly string[] = [
  'SESSION START — do this BEFORE any other work:',
  '1. treecontext_status — check resume_pointers ("newest N of M" means',
  '   stale pointers need supersession cleanup).',
  '   Fetch each resume pointer via treecontext_export(node_id).',
  `2. treecontext_query("${ORIENTATION_QUERY}") recovers the thread around the resume pointers status found.`,
  'Only then respond to the user.',
  WORKER_SKIP_LINE,
]

/** D382: what a ticket-door worker's own server says in place of the
 *  session-start routine: its first message is where it begins. */
const WORKER_START_LINES: readonly string[] = [
  'WORKER START — treecontext\'s ticket door started you as a worker of a run.',
  'Your first message holds your brief and the checkpoint(s) in effect (or',
  'says there are none, or that your instructions were invalid): begin there.',
]

const CARD_BODY: readonly string[] = [
  '',
  'Hooks capture a session on Claude Code, and on Codex CLI or Antigravity',
  'CLI where their hooks are installed and running; elsewhere only what you',
  'insert is kept. Insert the *why*: decisions, plans, rejected alternatives,',
  'constraints. Attach a file as a node with media_ref (uri,',
  'mime_type) and a description.',
  '',
  'Hits return a bounded preview ending in an availability marker -',
  'treecontext_export(node_id) fetches the whole thing. "[capture gap]"',
  'entries mark journal holes - trust them over assuming completeness.',
  '',
  'CHECKPOINTS come in two kinds:',
  '- Bookmark: when the stop hook asks, insert a short "where I am, next"',
  '  note with metadata.kind="bookmark".',
  '- Chapter summary: when the developer says "checkpoint", insert a curated',
  '  summary with metadata.next_session=true and supersedes: [the previous',
  '  chapter\'s id]. Then suggest that this is a good moment to /clear.',
  'After a /clear, your first reply opens with the re-orientation packet you',
  'received at session start, shown to the developer as is, in order:',
  'chapter, bookmark, recent developer turns.',
  'Handoff: export the chapter summaries to a file in the repository and',
  'commit it; the teammate pulls and imports it with treecontext_import',
  'and the file\'s path.',
  'When capture or recall looks wrong, run `treecontext doctor` before',
  'anything else.',
  'Long form: load the treecontext-reference skill on demand.',
  '',
  'Tag other plans with metadata.next_session=true; pass supersedes:',
  '[old_node_ids] when one replaces another. treecontext_query takes',
  'time_range and sort_by. Don\'t put project facts in global auto-memory.',
]

/** Every session's card but a ticket-door worker's. */
export const INSTRUCTIONS_BRIEF_LEXICAL: string = [...SESSION_START_LINES, ...CARD_BODY].join('\n')

/** D382: a ticket-door worker's card, served only where serve trusts the
 *  worker's lane (trustedWorkerLane): the same body, no routine. */
export const INSTRUCTIONS_WORKER_LEXICAL: string = [...WORKER_START_LINES, ...CARD_BODY].join('\n')

export function resolveInstructions(variant: 'brief' | 'none', opts: { worker?: boolean } = {}): string {
  // One backend, one instruction set: 'verbose' was removed outright at
  // the 0.1 corpus audit (D4) — the parser now refuses it instead of
  // silently serving brief
  // lexical text when the tree variants left with the tree era
  // (deletion phase, 2026-07-25). 'none' stays for clients whose hook
  // channel already delivers the trigger.
  // A ticket-door worker (D382) gets its own card, never the routine.
  if (variant === 'none') return ''
  return opts.worker === true ? INSTRUCTIONS_WORKER_LEXICAL : INSTRUCTIONS_BRIEF_LEXICAL
}
