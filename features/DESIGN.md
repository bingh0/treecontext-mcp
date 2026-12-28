# treecontext — design

*The orienting document: what this is, why it is shaped this way, and
where the boundaries are. How the pieces fit mechanically is
[ARCHITECTURE.md](../ARCHITECTURE.md); what the system promises is the
feature corpus beside this file; what it deliberately does not do is
the `OUT-OF-SCOPE.md` fence beside it; the rulings every tag below
names are in `DOCKET.md` beside it. This file is the front door to all
of them, and it lives here, beside the corpus, so the docket lint reads
it (D200). Edit doctrine: nobody edits this file outside a discussion;
the agent holds the pen, and every change appends one changelog line
naming the ruling that sanctioned it. A `ruled` constraint changes only
by the visionary's reversal; a `chosen` one by a discussion at a lower
bar. A change with no changelog line is drift.*

## What it is

A searchable chat-session journal for AI coding agents: a TypeScript
library plus MCP server that captures what happened in a session —
every prompt, every tool call, every response — and makes it
recallable in the next one. An agent cold-starting (or surviving a
context clear) asks the journal "what was I working on, what was the
next step" instead of re-deriving it from scratch, replacing context
compaction as the recall mechanism and preserving prompt-cache
economics.

The charter (owner, 2026-07-16, in full at `tests/journal/README.md`):
capture is automatic and unfiltered, recall is search over a local
SQLite store, and the system serves **multiple agents** — concurrent
sessions, subagents, and worktree clones journal into namespaces of
one store, isolated by default and mergeable on purpose. [ruled: D2, D9]

Two consumption modes, one store:

- **MCP server** (`treecontext serve`, stdio): eight tools —
  `query`, `status`, `insert`, `delete`, `clear`, `export`, `import`,
  `merge_from_agent` — gated by tool-access policies
  (`full` / `contributor` / `read_only`). A delete of an id the store
  does not hold deletes nothing and says the id was not found.
  [ruled: D1772] A delete makes no retired resume pointer or note live
  again: its reply names those the deleted entry had superseded, and how
  one comes back. (A run's checkpoints and briefs carry no such mark:
  which is in effect is read from the newer row, so with that row gone the
  older one is in effect again.) The tool says that the journal's record
  of the call that wrote an entry keeps its text. [ruled: D1869, D1870]
- **Library** (`FlatStore`): the same journal with no server, no
  transport, no hooks — for programs that want a memory, not an agent.

## The design stance: earned minimalism

The design is the minimum necessary to honor the charter, and the
minimalism is earned, not aesthetic. Trees (RAPTOR, MemTree,
BIRCH-PCA), a dual-tree promotion pipeline, and dense query fusion
were each **built, benchmarked, and removed** — machinery a chat
journal measurably did not need. What survived is a flat SQLite store
with FTS5 BM25, zstd-compressed content, and a handful of columns that
make its promises database-enforced.

The dead ends were not wasted: they proved where the extension seams
belong. Each is held open as an explicit seam, not speculative code:

- **Dense retrieval** is not planned: it never worked in testing, and
  whether a new idea could make it work is an open research question.
  If one is ever proposed it would be a fused, opt-in second ranked
  list, never a dependency, never a default (the fence has the full
  ruling). [ruled: D5, D18, D73, D1230]
- **Capture platforms**: any platform's events enter through the
  library staging surface; Claude Code is the reference platform, and
  a platform ships capture only after live-payload verification
  (`docs/hooks/adding-a-platform.md`). [ruled: D29, D30]
- **Multi-agent**: namespaces carry the story, and since v0.1 the
  invariants live in the database itself — see "the store as arbiter"
  below.

## The three load-bearing decisions

**1. The store is the arbiter** (ruled 2026-08-12,
`tests/server/design/store-as-arbiter.md`; amended 2026-08-20, same
document §8). Correctness in a multi-writer world does not depend on
lockfiles or polite processes: dedup is enforced by database
constraints, the capture drain claims its batches atomically, and the
primary claim is a heartbeat-TTL `leases` row inside the database.
Every consumer — server, hook, library caller, a second copy of any of
them — inherits the invariants by opening the store. Since the
amendment, a second server on an occupied namespace serves alongside
the holder instead of refusing: writer safety comes from the store's
constraints, and the claim's remaining duties are visibility and
attribution (`stores merge` keeps true exclusivity). This was a late
rearchitecture, replacing a shipped lockfile model the owner ruled "a
technical oversight"; the lesson it encodes is that concurrency
properties belong where every process must pass, not in per-process
discipline. [ruled: D80, D81, D96]

**2. Capture is honest or it is nothing.** No tool invocation is ever
filtered out; dropped or failed events leave explicit `[capture gap]`
tombstones rather than silent holes; retention archives whole sessions
to disk *before* deleting rows and refuses to evict what it cannot
archive; eviction order respects measured reliance (what recall
actually returned) and never touches the newest session. The journal's
value is that its silences are as trustworthy as its records.
[ruled: D3, D22, D48, D55, D118, D171, D175, D179]

**3. The feature corpus is the control layer** (aBDD). The `.feature`
files under `features/` are the product spec, written in owner language,
audited by the owner, and enforced by guards that make the suite
structurally unable to lie about what it checked (dialect gate, orphan
ratchet, wip registers with written whole-feature rulings, tag
allowlist, step-source lint — inventory in `tests/journal/README.md`;
the two-parser cross-check retired 2026-08-26 when gnt became sole
executor and there was no second parser left to disagree). Declined scope is recorded on
the fences with its why and date; re-opening a fence entry is an owner
decision. Every hardening program in the beta closed through
adversarial review with all confirmed findings fixed and scenarios
pinning what the review found, and the review records are committed
alongside the code they audited. [ruled: D15, D31, D74, D101]

## Trust model, in one paragraph

Everything is local: one SQLite file per project under
`~/.treecontext/stores/`, no network surface (the HTTP transport was
removed at the 0.1 audit as unused), no telemetry unless explicitly
opted in — and the one opt-in instrument writes to a local file beside
the store. Journal contents are treated as untrusted input at recall
time (prompt injection is the consuming agent's boundary), the
repository being worked in is untrusted for store selection (bindings
live in the home directory, not the repo), and everything the tool
writes under `~/.treecontext` is private by mode — directories `0700`,
regular files `0600` on create. Writes elsewhere
follow platform convention (the ccr config this tool wires is `0644`
beside its siblings; installer wrappers are executable). The full
contract is [docs/security.md](../docs/security.md). [ruled: D28, D77]

## Ecosystem

treecontext-mcp stands alone at runtime, and is coupled at the spec
layer to the gherkin toolchain: `gherkin-node-test` (gnt) is the
charter suite's linter and executor, and the corpus is written in a
pinned dialect subset portable verbatim to the Rust sibling (gct).
Alongside gnt/gct/gt/ccr, this repository is a public exemplar of
aBDD practice — the corpus, the fences, the design notes, and the
review records are release deliverables, not internal residue. An npm
metapackage bundling the toolchain was planned in the 2026-08-15 release
plan (`docs/public-release.md`, historical); it is not scheduled.

## The hackathon re-cut (interview of 2026-10-05 to 2026-10-07)

The first public release, `0.1.0-beta.1` on `2026-10-12` under the npm
`beta` dist-tag, with `0.1.0-beta.2` by `2026-10-16` and `0.1.0` final
after the competition, is cut for a junior four-person hackathon team on
macOS working the aBDD toolchain through Claude Code with /clear instead
of compaction. [ruled: D192, D197] Recorded 2026-10-08: the beta.2 set
was built on 2026-10-08, before `0.1.0-beta.1` was cut, and ships inside
`0.1.0-beta.1`; the chunk bullets below that say "beta.2 build" name
the set, not the release that carries it; the fold awaits the owner's
ratification. [ruled: D253] The constraints the build must not cross:

- **Two kinds of checkpoint, distinguishable everywhere.** The bookmark
  is automatic, cheap and low in signal; the chapter summary is the
  developer's deliberate, high-signal note. Search ranks the chapter
  above the bookmark; a new bookmark supersedes the session's previous
  one; chapters keep today's supersession rule. Amended 2026-10-10: the
  chapter-over-bookmark promise holds on the page as served: after the
  cut and after recency fusion, a matching chapter is placed above the
  bookmarks it shares a match with, and the bookmark's score factor is
  retired, so a bookmark stays findable by its own words in a mature
  store; a metadata filter on flat keys narrows the candidates in the
  query itself. [ruled: D158, D166, D183, D262, D268, D275] Amended
  2026-12-24: status and the opening line of the packet after a `/clear`
  name a live resume pointer by the kind word its writer gave it, and what
  is listed, seated, handed off and held still reads the two kinds.
  [ruled: D1788, D1789] So do a fresh start's own lines and its line of
  other lanes. [ruled: D1848]
- **The bookmark is the stop hook's second duty.** At every turn end the
  hook checks the session's newest checkpoint against a configured
  interval, rounds and or minutes, default `20` rounds or `45` minutes
  whichever first, and blocks once to have the agent write a bookmark;
  a failed write is reported once and never blocks the developer. Capture
  of the response stays the hook's first duty. [ruled: D156, D157, D163]
- **The interval is set from inside the session through a treecontext
  command.** [ruled: D156] The command is the CLI's config command,
  invoked by the agent on the developer's word, so the ruled tool set is
  unchanged (D139). [chosen]
- **Re-orientation is one bounded packet, disclosed, never decided.**
  On a /clear the session-start hook emits: the session's newest chapter
  with its age and its one-hop referrers; the newest bookmark with its
  age, the count of entries between, and its referrers; the newest `5`
  developer turns since the bookmark, each cut to its first line with
  its length, with the omitted count; the one-line chapter reminder.
  About `3000` characters; anything more is the agent's deliberate fetch
  by id. [ruled: D187, D162, D186, D1570, D1571, D1663] The packet rides the hook's
  `additionalContext`, the same channel the rehydration text uses today.
  [chosen] Recorded 2026-10-08: the closing line is settled in the code,
  not in a ruling — the packet ends with the one-line chapter
  reminder when the session has a chapter summary; on a no-chapter day
  the once-a-day nudge of D198 carries the reminder on the first clear of
  the local day, and later clears that day close with no reminder line
  (`src/checkpoints.ts`, the packet's closing branch). [ruled: D252]
  Amended 2026-12-24: sessions of one checkout share a lane, so one may
  retire another's chapter; the packet still gives a session its own,
  followed by one line naming the entry that replaced it in the lane's
  list (id, writer, age, first line) and asking the agent to read it
  before it resumes. Status and a fresh start show the lane's live
  pointers. [ruled: D1830] A bookmark is kept the same way. The retiring
  entry's session is read as the store holds it when the packet is built,
  a guessed one included, and the line names an entry and a writer, never
  a session id. [ruled: D1831] A pointer the chain itself retired, before
  or after another session did, stays retired; so does one the session has
  moved past (it retired the entry that replaced it, or wrote a newer
  bookmark), and one whose retiring entry the store no longer holds.
  [ruled: D1832] The two lines stand among the opening lines and give way
  to the entry's id and the ask where the packet would pass its limit, and
  the handoffs to their count where it still would. [ruled: D1833] A
  packet cut at its limit keeps its end: the line that a record authorises
  nothing new, and the way to leave a chapter summary. [ruled: D1862]
- **Scenarios bind on the packet and on the instructions, never on the
  model's reply.** [ruled: D188]
- **The novice is carried by the instructions.** The handshake text
  teaches the two kinds, the word that writes a chapter, the packet's
  shape, the handoff steps, the suggestion to clear after a chapter, and
  doctor as the first move when something looks wrong; the nudge for a
  developer with no checkpoint fires on the first /clear of the machine's
  local calendar day. [ruled: D174, D173, D179, D198] The nudge's
  once-a-day mark is a row in the store keyed by session and local date.
  [chosen]
- **Lanes, append-only, like git.** The main lane and every derivative
  stay their own; any writer may append into any lane with writer and
  reference stamped by the store; nothing outside the writer's lane is
  modified; a cross-lane supersession is a pointer the owning lane sees
  at its next re-orientation, never a flag flip; only a lane's own
  writer retires its pointers. References follow git conventions: name
  by id, say what you respond to, the store keeps the reverse index, one
  hop shown by default. [ruled: D169, D186] The reverse index is a
  table keyed by referenced id, filled on insert from a `refs` list in
  metadata, and `supersedes` across lanes writes a reference instead of
  flipping the target's flags. [chosen]
- **Self is recovered from where a session runs, not its process.** The
  session-start hook registers self, worktree, branch and directory,
  under the session id; the server stamps tool-written rows by looking
  up that session. A restarted worktree resumes its own thread; a new
  worktree is a new subagent process; a group member orients on self and
  group (deferred, D209: group orientation is not built). A subagent's
  compaction, which the client announces as a start under the session's id,
  is not the session's start and changes nothing of it. [ruled: D1881] A
  compaction of the session's own moves it to another checkout only where
  the folder of its transcript says that the client itself moved it, or where
  the checkout it is registered in is gone, a removed worktree; the
  directory a shell stands in does not say so. The folder does not follow
  the client into a worktree that a `WorktreeCreate` hook made, so that
  session stays where it is registered until a start inside the worktree.
  [ruled: D1884]
  Namespaces stay
  the process-level boundary; lanes are metadata
  inside them. [ruled: D167, D190, D168, D196] Writer identity on
  captured rows comes from the payload's agent id, agent type and cwd,
  which the hooks already receive; the registration lives in the store
  table `session_registry` (migration 027). [chosen] Revised 2026-10-08:
  this bullet first placed the registration in the existing
  session-annotation channel; the build replaced that means with the
  registry table (D235), as the self-registration bullet below records.
- **The orchestrator reads a subagent's summary and its trail.** The
  summary is findable by search and marked as the subagent's; the trail
  is readable on its own by writer. A new subagent starts from its
  role's prior trail and the plan it was spawned under, not the whole
  history by default. [ruled: D147, D148, D150] The trail gives the
  subagent's report once: the call it handed the report back through is
  a preview where the summary returned with it holds the same report;
  every copy stays stored. [ruled: D1835, D1836, D1837]
- **Handoff is a file through the repository, pull model.** Summaries by
  default, the whole journal by deliberate choice with a secrets
  warning; the file says in itself who, when, from where, what, and the
  one import step; every imported entry is marked as imported from that
  file by the importer, the file's claims kept as data; everything new
  lands, anything truly present anywhere in the store is left alone,
  identity first and content only without ids, never a failure on a
  duplicate; file-bound content never transits the conversation and
  carries no cap, inline keeps today's `10000`; timestamps universal,
  skew disclosed. Two doors: a path argument on the tools, built first,
  and terminal commands. [ruled: D149, D151, D164, D165, D170, D172,
  D177, D184, D199] The path argument is accepted only inside the
  project directory, so the agent cannot be steered into writing
  elsewhere. [chosen] What a file names (its sender, its own name, its
  entries' ids and writers) is printed on one line and cut, wherever the
  packet, a fresh start, the status or the line beside a tool's result
  shows it: a value from a file never adds a line to them.
  [ruled: D1860] The first line they quote of an entry's text ends at any
  line end Unicode names. [ruled: D1861] A date in a file that no calendar
  holds costs them that date alone. [ruled: D1863] A search, an export, the
  status and a merge read past it too, whatever number the file gives.
  [ruled: D1887] Where a moment is written as text, such a one is said to be
  unknown, beside the number. [ruled: D1888] In a search's ranking and
  in the retention sweep it is the oldest, never the newest. [ruled: D1889]
- **Other clients: a dated matrix and a doctor that knows each one.**
  Capture is promised only where verified live, Claude Code alone; the
  matrix documents each client's hook support with the documentation's
  date; doctor states each documented client's mode, state, correctness
  and remedy; the installer writes nothing for a client that reads the
  Claude file, and for a copying client, Codex CLI (Gemini CLI too until
  its retirement), it copies the hooks only behind the existing
  experimental flag, writing the tools alone without it; Gemini CLI is
  an archived platform, swept by uninstall and named by doctor while an
  earlier install's entry is left. [ruled: D153, D208, D399]
- **Availability and ops burden.** Nothing treecontext does blocks a
  turn; capture degrades with a gap marker; doctor names the cause in
  one command; the sprint runs with zero maintenance. Performance
  figures for the new moments are aspirational ranges, never gates.
  [ruled: D175, D178, D176]
- **The build pattern.** Fable produces the feature files; a cold Fable
  review of them by the CINO layers precedes any build; Opus subagents
  build; Opus reviews first and Fable last, both ordered by the CINO
  layers and the blind family. The coverage harness ships report-only;
  the two-axis bar and the latency gate move to `0.1.x`. [ruled: D202,
  D194]
- **Chosen means of the beta.1 build, chunk 1 (2026-10-08).** The
  interval and the nudge mark live in the store's own config table:
  `checkpoint_interval` as rounds, minutes and the echo text, and
  `reorient_nudge:<session>:<local date>`; the command is `treecontext
  config checkpoint-interval <value>`, invoked by the agent through the
  shell, never an MCP tool. A bookmark is a curated entry with metadata
  kind `bookmark`; a chapter summary is one with `next_session`; a
  live chapter is placed above the bookmarks it shares a match with on
  the page as served (the bookmark's `0.25` rank factor, the weight
  assistant prose carried, was retired 2026-10-10, D275). "Effectively off" is any limit above
  about three hundred rounds or a day. A retraction is written as a
  chapter summary that supersedes the one it names, and status pointers
  carry `kind` and the ids they supersede. The packet reads the handoff
  line from `_handoff_file` and `_handoff_sender` metadata, which the
  handoff chunk stamps on import. The session-start hook is wired on the
  clear and resume matchers as well as startup, so an existing install
  reinstalls to receive the packet. Text naming no interval is a usage
  error. [ruled: D217] A /clear mints a new session id: the developer's
  session for re-orientation is the chain of ids linked through clears on
  one process, read from the pid beacon's predecessor before the hook
  rewrites it; the nudge and bookmark supersession key on the chain, and
  the stop hook records each ask so it never asks twice within one
  interval. [ruled: D216]
- **Chosen means of the beta.1 build, chunk 2 (2026-10-08).** The
  import tool is the handoff door, and every import through it is a
  handoff: it stamps every entry it lands with `_handoff_file` (the
  import's label, naming the file), `_handoff_importer` (the importing
  session), `_handoff_imported_at`, and `_handoff_sender` (the file's own
  `exported_by` claim, which every export now writes as `<user>@<host>`).
  The file's claims of session, writer, author, agent, namespace, merge
  provenance, supersession and pointer state (`next_session`, `status`),
  and every `_cc_session*`, `_relied*` and `_handoff_*` key, move verbatim
  into `_handoff_claims`; the importer sets the row's read-only flag,
  decay exemption, utility and source. The entry's lane is `session_id`
  `handoff:<claimed session>`, a claimed `supersedes` becomes `refs`, and
  the packet's handoff line, "Handoff claimed from <sender>", reads the
  newest chapter the file claims and calls a time more than five minutes
  ahead the future. Already present means, in order, an id held by any
  lane or named by any lane's `_merged_from_node_id`, then content, in
  every lane, for an entry with no id; an id held with different content
  is left alone and counted as an id conflict, and an entry that is not
  an object is counted as malformed. The curated unique index leaves
  handoff lanes out (migration 025, one shared definition), so identity
  alone decides there; retention never takes a handoff lane for the
  newest session and orders it by import time. The library import without
  the handoff marks stays the archive restore's faithful round-trip.
  [ruled: D218, D219, D220, D221, D222, D223, D224]
- **Chosen means of the beta.2 build, chunk 6: doctor per client
  (2026-10-08).** Each documented client's doctor row ends in one clause,
  `the client <mode>; state: <state>; remedy: <remedy>`, its mode worded
  as the README matrix words it. A client is installed when the directory
  detection already looks for exists (`~/.codex`, `~/.gemini`, VS Code's
  `Code/User`, `~/.cursor`, OpenCode's config directory). The copy a
  copying client gets behind the experimental flag is the Claude Code
  block install writes today, running the same `~/.claude/hooks/tc-*`
  scripts: verbatim under `hooks` in `~/.codex/hooks.json` (doctor also
  reads the top level an older build wrote and `[hooks]` in
  `~/.codex/config.toml`), and, until D399 retired Gemini CLI, in
  `~/.gemini/settings.json` with events renamed UserPromptSubmit→
  BeforeAgent, PreToolUse→BeforeTool, PostToolUse→AfterTool,
  PreCompact→PreCompress, Stop and the subagent events dropped, matchers
  kept, Claude's Windows `shell` key dropped. A
  command is treecontext's only when it runs a known script in
  `<home>/.claude/hooks/` or is an earlier build's spelling. A copy is
  consistent when its treecontext entries equal that block's, foreign
  hooks and matcher order aside, it sits in one place only, and the
  scripts it runs exist; the flagged install command both copies and
  rewrites, clearing `[hooks]` in config.toml as well, and uninstall
  removes both. Uninstalling Claude Code keeps the scripts while a copy
  runs them and names the uninstall to run first. VS Code's `chat.useClaudeHooks` is read from its
  user `settings.json` as JSON with comments, unset counting as off; the
  Claude Code block counts as installed when `~/.claude/settings.json`
  holds this build's block. [ruled: D225] For VS Code and Cursor the
  experimental flag writes nothing and prints one line; their adapters
  stay in source, unwired; a hook file an earlier build wrote for them is
  a second route doctor warns about, remedied by `uninstall --agent
  vscode|cursor --hooks-only`. [ruled: D226]
- **Chosen means of the beta.2 build, references and lanes
  (2026-10-08).** An entry names what it responds to in `metadata.refs`,
  one id or a list. The store's reverse index is the table `node_refs`
  (referenced id, referring id), created by migration 026 with a backfill
  and kept by triggers on `nodes` — insert, a change of `$.refs`, delete
  — so ingestion, import, merge and restore maintain it unaware. The
  referenced-by block is one hop and bounded the same way on every read
  surface: the count of all referrers in the entry's own namespace, and
  one referrer's id, writer, age and first line cut to 80 characters —
  the newest from another lane when there is one, else the newest —
  never its full content and never its own referrers. Search hits and a
  fetch by id carry it as `referencedBy` (absent when nothing refers);
  the whole-journal export carries none; the packet's line under each
  checkpoint reads `referenced by: <id> (newest of N), <writer>, <age>
  old: "<first line>"`, or `none`. The writer shown is the importer's
  mark, then `_writer`, then `agent_type`, then the session. Supersession
  follows the lane: the lane key is the `handoff:` session key of an
  imported entry, else `_writer`, else `agent_type`, else the main lane
  (the session is not part of it). A target in the writer's own lane is
  retired as before; a target in another's is left byte for byte, its id
  is added to the new entry's `refs`, and the insert reply lists it under
  `referenced`. The server stamps `_writer` itself: a tool-written row by
  looking the session up in the registry at insert, made exact by the
  call's own PostToolUse echo at the drain, and a caller's copy of the
  stamp is dropped (D240). A dedup hit records no refs and the reply lists them as
  `refs_not_recorded`; the survivor is never modified. The insert tool
  drops caller `_handoff_*` keys. A bookmark's automatic supersession
  is per session per lane (D241, D245). [ruled: D227, D228] Revised
  2026-10-08: this bullet first said the lane key was a claim until the
  server stamped `_writer`, so the protection was inert for real
  subagents, which wrote neither key, and that a bookmark's supersession
  stayed session-scoped (D166); the self-registration build made the
  server stamp the writer by registry lookup and the echo (D240) and
  scoped bookmark supersession to the lane (D241, D245).
- **Chosen means of the beta.2 build, chunk 4: the file-bound handoff
  (2026-10-08).** `treecontext_export` without a node id exports a
  handoff: `form` is `summaries`, the default (live `next_session`
  pointers that are not bookmarks, and rows of `kind`
  `subagent-summary`), or `whole`, which writes nothing and returns the
  secrets warning until it is called again with `secrets_acknowledged:
  true`. With `path` the server writes the file itself, uncapped, and
  replies with the file's name and the count alone; without it the reply
  is inline, the newest `10000` at most (`max_export_nodes`, default and
  ceiling), stating `omitted` and the way to the rest. The file's head:
  `exported_by`, `exported_at`, `project`, `treecontext_version`,
  `holds`, `to_import`, then `form`, `node_count`, `version`,
  `namespace`; on import only `exported_by` is read, as a claim.
  `treecontext_import` takes `path` or pasted `data` with `label`, never
  both; a path import is uncapped and labelled with its path. Both tools
  hold a path to the project directory the server was started for
  (`--project-dir`, `TREECONTEXT_PROJECT_DIR`, the working directory),
  resolved through the links of every existing directory, never a link
  as the file itself. From a shell, `treecontext export <path> [--whole
  --yes]` writes the same bytes the tool writes, and `treecontext import
  <path>` imports with the importer `shell:<user>@<host>`; the tree-era
  tombstone remains only for a `.msgpack` dump. Inside the project, a
  path under `.git` is refused and an existing file is replaced only
  when it is itself a handoff (`form` and `exported_by` at its head); a
  file read by path that is not JSON is refused without echoing it. The
  tool's export without a node id is the summaries handoff, so the
  library and shielding scenarios' whole exports were reworded to choose
  the whole form. [ruled: D229, D230, D231, D232, D233, D234]

- **Chosen means of the beta.2 build, self registration, writer stamps,
  worktree self and subagent trails (2026-10-08).** The registry is a
  store table, `session_registry` (migration 027), rather than the
  session-annotation files the self bullet above names: one row per
  session and agent, the session's own row (empty agent id) holding its
  worktree (a linked worktree's directory name, none for the main
  checkout), branch, directory, top level and common dir as git reports
  them, a subagent's row its agent id, type, start and stop. The
  session-start hook registers the self on every start; two new hooks,
  SubagentStart and SubagentStop, register and retire a subagent under
  the parent's session id, and SubagentStop stages the subagent's last
  message as its summary, kind `subagent-summary`. Captured rows take
  `_writer` from the payload's agent type at the drain (`_writer_src`
  `hook`). Tool-written rows are stamped at insert by the server from the
  session it resolves, then made exact at the drain by the call's own
  PostToolUse echo (matched by the node id its result names, `echo`). At
  insert: no subagent live, the self, `main` or `worktree:<name>` with
  `_worktree` and `_branch` (`self`); a subagent live but the session's
  own agent seen by a hook since it started, the self (`concurrent`); one
  live and no such sign, that subagent (`provisional`); several, the self
  with the candidates, owning no lane (`ambiguous`). The reply says the
  writer and, for the three guesses, a `writer_note`. The heal acts only
  on a row the call created, of its own session, within 60 seconds. When
  the echo moves a row to another lane, what the first stamp did across
  lanes is put right: pointers it retired that the new lane does not own
  are restored (to an earlier retirement when they had one, from
  `_superseded_prior`) and become references; a retirement it suffered
  from another lane is undone and becomes a reference on the retiring
  row; supersessions it could not perform (`_supersedes_referenced`) are
  performed if the new lane owns them; a restored bookmark stays retired
  when its lane already has a newer live one.
  Caller copies of the stamp are dropped. The lane key reads `_writer`,
  `main` and no writer being one lane; a row naming a subagent's agent id
  never stands in for the orchestrator's checkpoints in the packet, and a
  bookmark retires only its own lane's previous one. A fresh start in a
  linked worktree opens its packet with the worktree's own newest live
  chapter and the brief addressed to it, an entry whose `brief_for` names
  the worktree, written by the orchestrator before the worktree's first
  session; its status lists its own lane's pointers (`scope: "all"` for
  every lane). A `provisional` caller searches its role's trail, the
  spawning lane's live pointers, entries briefing its role and their
  one-hop references, windows included; `scope: "all"` widens it, and
  every other caller searches the whole store. A writer's trail is
  `treecontext_export` with `writer`, outside the handoff's summaries
  default. Every session (re)start retires the session's live subagents.
  Amended 2026-10-10: a SubagentStop no SubagentStart registered, with
  no agent type, is the client's own internal agent, staged as kind
  `internal-summary` with writer `claude-code`, outside the summaries
  default, the packet and the resume pointers. [ruled: D235, D236,
  D237, D238, D239, D240, D241, D242, D243, D244, D245, D263]
  Amended 2026-11-02: the subagent's report is read from where the
  client put it — on Claude Code 2.1.271 and later in auto mode, the
  `message` of its `SubagentHandback` tool call in its own transcript,
  the payload's text being only its closing words; a pinned payload
  shape below the feature layer, no scenario's words changed. [ruled:
  D371]
  Amended 2026-11-28: an Agent-tool subagent the client sends back to
  hand back the very words it closed with keeps its first stop's row as
  its one summary, nothing staged beside it, and ends once, at the stop
  after its hand-back. [ruled: D1362]
  Amended 2026-11-02: the main checkout is a lane like any worktree.
  Status is scoped to the session's own lane for both, the block
  counting other lanes and naming at most three with kind and age, never
  text; a main checkout's fresh start opens on the main lane's own
  chapter (or bookmark) the way a worktree's does, the other lanes
  counted and named, outside the budget. The default search is the
  session's own lane, read from the registry at the search: the sessions
  that ran in that checkout, each helper's report by its parent link,
  the lane's imports, never a helper's trail; the export trail reads the
  lane the same way; a caller that cannot be told apart still searches
  the whole store (D240), and a worker of the ticket door searches as
  its harness feeds it. After a restart the lane's own chapter is found
  by the orientation search and never contradicted; first place is not
  promised. A recovery snapshot is claimed only from the own lane and its
  row written in the claiming session; a subagent's compaction leaves none.
  [ruled: D1883] A row stamped `unregistered` is
  "writer unknown", its own lane for supersession, never main's; a row
  with no stamp at all stays main's. Nothing new is stamped and nothing
  stored is rewritten. [ruled: D372, D373, D374, D375, D376, D377]
  Amended 2026-11-29: the words of a lane-scoped search's reply name
  the whole of what the search covers, the one-hop reach included: the
  entries the lane's live resume pointers and briefs refer to, whichever
  lane holds them, so a hit from another lane reads as referred to and
  not as a leak; what a search covers is unchanged. [ruled: D1610] An
  export of one entry by id counts that entry in the session's
  statistics, as every other export does. [ruled: D1609]
  Amended 2026-12-24 (the owner's ruling of 2026-12-02): the last place of
  a lane-scoped relevance page of two or more goes to the newest live
  resume pointer that is not a bookmark and shares a word with the
  search, the session's own (over its `/clear` chain) before the
  checkout's, whatever other live pointer the page holds; first place is
  still not promised. [ruled: D1776, D1777]
  Amended 2026-12-25 (the owner's rulings of 2026-12-02): status gives each
  pointer's id, label, lane, age, opening words and what it replaced, never
  its metadata, as one line of JSON; the count of other lanes' pointers is
  `other_lane_pointers`; a status of every lane lists each lane's newest
  pointer first, then the rest up to `20`, and counts the lanes and what it
  left out; a search of the whole store says so.
  [ruled: D1844, D1845, D1846, D1850]
  Amended 2026-11-29 (amending the 2026-10-10 amendment above, D263): the
  client's own text is kept whole and fenced. A SubagentStop that names
  no agent type is the client's side call unless a registration for its
  agent id was read and found; a registry the hook cannot read fences it,
  and so does a stop typed with one of the client's own fork labels,
  which raises a field finding. It is staged as kind `client-side-call`,
  writer `claude-code`, from the payload's text alone. The drain stamps
  every client kind (the side call, the compaction summary, the legacy
  `internal-summary`) `claude-code`, never an agent id's or a worker's.
  [ruled: D1611, D1612, D1613, D1614, D1620] The fence is one predicate,
  ANDed at the top of every reader that hands a row's text to a model or
  a file, outside every scope: a search under any scope (`all` and `run`
  included), its windows and anchor, the aside's trails and its "nothing
  matched anywhere", a writer's trail, the resume pointers, the packet's
  handoff line, the bookmark ask's counts, the supersession preview and
  the "referenced by" line (a fenced referrer counted, never quoted). It
  opens only for a search whose `metadata_filter` names the kind, an
  export by the row's id, the trail of `writer: "claude-code"` and the
  whole export; it reads the fenced rows by a partial index. The
  compaction summary is not fenced; every returned row of a client kind
  says whose it is. [ruled: D1615, D1616, D1617] Migration 054 fences
  what a store holds: 029's predicate again, handoff lanes included, then
  every `internal-summary`, content unchanged. The insert tool drops a
  kind only the store writes and says so; an import, a restore and a
  merge land a row of a client kind, or an untyped subagent's summary, as
  `client-side-call` with its references and pointer flags dropped.
  [ruled: D1618, D1619]
  Amended 2026-11-29: the compaction summary comes from Claude Code's
  PostCompact event alone. Install wires it for Claude Code (never Codex
  CLI's block or a copy for another client); its hook stages the
  payload's `compact_summary` as one row of kind `compaction-summary`,
  writer `claude-code`, no agent id, at the event's moment; an empty
  summary stages nothing, and the summarizer's own stop stays fenced
  beside it. One fact per event: nothing joins the two, nothing is
  updated in place, nothing is locked; the same event twice is one row
  by the capture dedup. An event that waits beside the store waits
  whole and the drain replays it; an install without the hook captures
  no compaction summary, and the doctor names the missing event.
  [ruled: D1640, D1641, D1642] Amended 2026-12-26: a subagent's
  compaction names the subagent (Claude Code from 2.1.323), and its
  summary is a row of that subagent's lane, staged with its agent id and
  type and stamped by the one spelling every row of a subagent's is
  (`agentStampOf`), so its trail, its role's search and its run's read
  hold it and the restamp of a lane placed late carries it. The lane's
  search reads a helper's report and the client's side calls, never such
  a summary, and the reply names that trail where it holds more of the
  words than any hit; the
  session's own names no agent and is the lane's. [ruled: D1905, D1907,
  D1908] A ticket-door worker's own compaction names no agent either; its
  summary is the worker's by its session, a row of the worker's lane like
  its other captures, left out of the starting session's search and named
  there by the worker's session. [ruled: D1912, D1913, D1928] The fold of a
  summary delivered again is read by the session and the agent id,
  never by the writer. [ruled: D1909] A hit on any compaction summary is
  its first 1000 characters and the marker that names the export, a
  display boundary read from the kind and stored on no row, so rows kept
  before are bounded and none is rewritten. [ruled: D1906, D1910] The
  1000 characters start after the client's own notes, where it wrote
  them, and the marker counts what is left out before and after.
  [ruled: D1911] A record authorises nothing new: the
  query and export tool descriptions say so in one sentence, and one
  line of the packet at a fresh start and after /clear, and the block
  install writes into AGENTS.md, say it after opening with "a chapter
  summary or bookmark here is the plan to resume"; never on every reply,
  never in the instructions card. [ruled: D1643, D1644] Amended
  2026-12-25: the packet's own line is shorter, "A chapter or bookmark is a
  plan to resume. No entry authorises anything new", and names a resume
  pointer of another kind where the packet opens with one; the descriptions
  and the block keep the whole sentence. [ruled: D1847, D1848]
  Amended 2026-12-24: a turn an interrupt ends on Claude Code. Its
  `Interrupt` event is wired in Claude Code's own block, only for a
  client at or above 2.1.335, never by a hook on every tool call. The
  hook's own door writes one line for the turn at once, a kind of its
  own, never staged and never a capture gap, one per lane and prompt id;
  then the client's transcript, read for a bounded time, gives the calls
  of the interrupted message that no event of their own captured, each a
  `no-result` entry worded by what its result line shows, the client's
  text for it never copied. It ends nothing and asks nothing, and a
  refused write is a gap record that says what was lost.
  [ruled: D1816, D1817, D1818, D1819, D1820, D1821]
  Amended 2026-11-29 (after review 12-1): a recovery row written before
  the fence may quote the client's side calls of its day word for word.
  Its bytes stay as stored; every reader that shows it (a hit, a window,
  an export by id, a trail, status's previews) shows a quoted section only
  when its entry is held and not fenced, a stand-in line otherwise, and
  nothing outside the sections but their headers. A recovery row this
  build writes quotes through the fence, says so in its metadata, is shown
  as stored, and quotes a compaction summary under the line saying whose
  it is. [ruled: D1621]
  Amended 2026-11-30 (after review 12-2): the echo of an agent's search,
  export or status call journaled before the fence repeats the reply of
  its day, side calls included. Its bytes stay as stored; every reader
  that shows it shows its tool line and Input, and one stand-in line in
  its Output's place. A read echo this build drains says in its metadata
  that its reply came through the fence and is shown as stored. A row an
  import or a merge lands keeps neither stamp, so a recovery row or an
  echo a file or another namespace carried in is judged against the
  receiving store's fence; a recovery row's quotes are judged against
  this store's own entries, and a held quote's own text cannot open a
  shown section. [ruled: D1622]
  Amended 2026-11-30 (after review 12-3): a read echo is shown as stored
  only on the word of the server that answered: every reply of a search,
  an export or a status call carries one top-level fact, the fence closed
  (no row of a fenced kind in it) or opened (the call named the kind, a
  fenced entry's id, the client's writer or the whole export), and the
  drain stamps the echo only when its reply, read whole, says closed. An
  older server's reply says nothing, so its echo is held whenever it is
  drained; so is the echo of a read that opened the fence. No clock and
  no stored time. The echo of a call that read a reply the server
  shielded to a file is held too. A held quote whose text is unknown
  holds the rest of its recovery row. [ruled: D1623]
  Amended 2026-11-30 (after review 12-4): every copy of a read meets
  that rule, on every client. Antigravity CLI's echo of a treecontext
  read is a read echo by the tool its call names. The echo of an import
  given pasted data shows its tool and label lines only. The echo of any
  other call that names a shielded reply's file by its name, names the
  shield or stores folder, or prints a reply that says the fence opened,
  is held. A stamp stands only while its stored reply says closed. A
  whole export written to a file holds every entry as stored. [ruled: D1624]
  Amended 2026-11-30 (the owner's ruling after review 12-5): the fence
  covers treecontext's own doors and the echoes of treecontext's own
  calls. A file read by another tool is journaled like any file and
  found by a default search: a whole export's file, a shielded reply's
  file, the store's database or archive, or a copy of one. The holds of
  D1624 that read the paths a call names are best effort: they miss a
  cd and a relative path, a copy, a search that prints no file name,
  and a folder set with shield_dir. [ruled: D1625] The echo of an
  import whose input names no path, and an Antigravity CLI call cut at
  the store's cap, are held as an import echo is. [ruled: D1626]
  Amended 2026-11-30 (after review 12-6): an import echo is shown as
  stored only when its input holds a path and an optional label and
  nothing else, each on one line; every Antigravity CLI call cut at the
  store's cap is held, whatever tool lines its text still holds.
  [ruled: D1627]
  Amended 2026-11-30 (after review 12-7): an import echo is shown as
  stored only when its own reply says, at its top level, that the
  server read the handoff from a file at path; the import refuses any
  argument it does not know. Every other import echo shows its tool
  line and a stand-in, its label held with its input. [ruled: D1628]
  Amended 2026-11-30 (after review 12-8): the server gives that word
  only when the path the agent sent is the file's own name, relative to
  the project or absolute; a path spelled any other way (a ./, a ..
  segment, a doubled slash) still imports, and its echo is held, so a
  pasted handoff ahead of .. segments is never shown. [ruled: D1629]
  Amended 2026-12-24 (beta.6, a probe and nothing built): on macOS a
  path that differs from the file's own name only in letter case is
  left as it is until one probe on the macOS lane of the release matrix
  has run; only if the probe shows its echo held does letter case alone
  count as the same name there, as on Windows, and never through a
  linked folder. [ruled: D1842] The probe is a test that runs on every
  system and prints one line saying what it saw; it holds Linux to "no
  such file", Windows to its word, and macOS to no outcome of that
  import; only the probe itself (its setup, its line, its control) can
  fail there. [ruled: D1843]
  Amended 2026-12-24: on Antigravity CLI the server's word is read after
  the two lines agy writes ahead of every reply, those two alone, whole
  and in order, and in agy's own rows only. [ruled: D1793]
  Added 2026-12-25 (the audit of beta.6): a refusal of the three tools
  that shows no entry (an error, a refused path, the whole export's
  warning, an id's first characters that fit several) says closed too, so
  its echo is shown as stored (an error's on Claude Code only: Codex CLI
  reports no result for a treecontext call answered with an error, and
  Antigravity CLI writes words of its own ahead of the reply's); an error of the language, whose text may
  quote a stored value, says nothing and stays held. [ruled: D1871]
  Amended 2026-11-30 (the owner's ruling after the second attack): "the
  developer said it" is the hooks' word alone. The insert tool writes
  notes: a caller's capture label is dropped and said back, its capture
  marks with it; a program with no hooks keeps its captures through the
  library. [ruled: D1660] One predicate says a row the hooks captured in
  this store: the capture label, in the store's own lanes, never written
  through the insert tool. A turn boundary is such a row of role user,
  the client's envelope included (a workflow's turn start, a turn between
  two replies); a developer turn is one that is no envelope, no door row
  and no worker's handed prompt (the packet's turns and count, the
  bookmark ask's rounds, the sidecar's tally). [ruled: D1661] The window's
  anchor is the nearest preceding developer turn; a window entry or a hit
  shows a role only for a captured row, any other row reading as a note
  whose role is its claim. [ruled: D1662] Where the server resolved the
  caller's session, a session the caller's metadata names is kept as a
  claim and the row is keyed to the caller's own session. [ruled: D1664]
  A hit of the client's envelope says Claude Code delivered it.
  [ruled: D1665] A namespace merge's back-pointer is the store's alone;
  the predicate reads the label by the store's own ladder, and a hit's
  role is a claim on every row it does not take. [ruled: D1666, D1667]
  A task notification ends at the first closing tag alone at the start of
  a line, and what follows it is read on its own, so what the developer
  types after it stays his turn; the client's tags are catalogued as a
  test over every recorded prompt and over shapes cited from the
  client's builders. [ruled: D1754, D1755] A message another Claude
  session sends this one is that session's, never the developer's: the
  packet lists it in a group of its own after his turns, it counts as a
  round of the bookmark ask and anchors the turn it opened, and its hit
  says another session sent it; a teammate's message stays the
  developer's until a recording shows it. [ruled: D1767] A notification
  the client builds with no task id is the client's only in its builder's
  shapes (a task type it gives one, or a log watch's event), and after a
  compaction a message another session sent is listed apart from "Recent
  user messages". [ruled: D1773, D1774] What the client delivers as a
  prompt is searched at the weight of captured tool output and, over the
  byte budget, archived after tool output and before the conversation; an
  old store's deliveries are re-ranked by what they read as and never
  relabelled, so a packet that reaches back to them lists them as before.
  [ruled: D1823, D1826] Open, not built: of the envelope list by origin,
  a teammate's message. [ruled: D1668]
  Amended 2026-11-30 (the owner's ruling on the read list): text an
  agent pastes into the input of one of treecontext's own read calls is
  outside the fence. The input is the caller's own words and its echo
  shows it as stored; the fence holds back what the store answers.
  [ruled: D1711] Open for beta.6 from the third smoke test, not built:
  an id asked for by its first characters, a status with scope "all"
  that shows a quiet lane's pointers, the scope block on replies with
  scope "all", and the pointer labels. [ruled: D1712]
  Also open for beta.6: the tests that depend on exact timing under
  load. [ruled: D1713] Their first part (beta.6, tests only): a test
  that names a hook's moment freezes the hook's clock and asserts the
  moment exactly; the clock runs, with one shared slack, only where a
  hook meets a locked store; a file another process writes is read
  after its rename; racing children say they are ready by a file.
  [ruled: D1720]
  Their second part (beta.6, tests only): a count of prepared statements
  does not depend on the wall clock, and a bound on a bounded wait takes
  a margin on a hosted runner. [ruled: D1775]
  Their third part (beta.6, tests only): a test waits, bounded, for what
  another process writes a moment after the sign the test looks for, and
  a process that failed is quoted by its own error stream. [ruled: D1875]
  A binding reads what its step says, and the scenarios of beta.6 each
  have a row in the mutation table. [ruled: D1876]
  The capture census counts the calls of a workflow's subagents with the
  session's, and looks for a call the store no longer holds in the archives
  its tombstones name. [ruled: D1874]
  And: a shorter copy of the record line in the packet, a compaction
  event delivered again late, the index of Antigravity CLI's read
  echoes, the import's strict arguments against real clients, and the
  development dependencies. [ruled: D1714]
  Amended 2026-11-30 (the release matrix on three systems): where a
  system has no flag that refuses a final symbolic link, a client's
  file is looked at before it is opened and refused if it is a link.
  On Windows no client process is recorded and the shared temp place
  is not checked; the import's word for a path spelled another way on
  Windows is open for beta.6. [ruled: D1715]
  The read of a session also says where it was registered, in the
  words a start uses (the worktree and its branch, or the main
  checkout, never a path), in every state: found live, gone or ended,
  or with no client process on record. [ruled: D1730, D1739, D1748] Where the
  registry holds none of these, it says so and names no place.
  [ruled: D1731, D1749]
  Open for beta.6: a newer Node measured beside the one in use on the
  developer's machine, by a hook's start and a test file that starts
  many. [ruled: D1716]
  Amended 2026-12-01 (at the release of beta.5): what the next beta
  starts from is a file in the repository; a check of the documentation
  against the release notes is a step of every release. [ruled: D1717]
  Amended 2026-12-24 (beta.6, the record only). A compaction while a
  workflow runs was probed, and nothing beyond what `D650` says is
  promised. [ruled: D1797] The server's notice at its exit is not built
  in beta.6. [ruled: D1798] The session id read as ambiguous on Windows
  is taken up as a defect, its design made in beta.6. [ruled: D1799]
  Core-path polish of Codex CLI and Antigravity CLI as main clients is
  reopened; workflows, legs and a bookmark ask from their side stay
  deferred. [ruled: D1800] Antigravity CLI refuses a field beside the
  three of its tool call, and the import's strict arguments held against
  real sessions. [ruled: D1801, D1802] The worker skills are not released
  with beta.6 and are scoped first. [ruled: D1803]
  Amended 2026-12-25 (beta.6, development only): the dependency bump, a
  step to a commit on a branch of its own, and the versions it reached.
  [ruled: D1839, D1840] And the MCP SDK the package ships, at `2.6.0`,
  its telemetry left off. [ruled: D1841]
  Amended 2026-11-28: on Claude Code a treecontext call's agent is read
  from the call's own record before any time rule. Install wires
  PreToolUse for treecontext's own tools to a hook that writes one file
  per call, named by the call's id, saying the session and the calling
  agent (a subagent names an agent id; a type alone is the main agent),
  deciding no permission; the server reads it by the request's own id
  inside the handler and deletes it, every handler at its start. A
  caller told by its record searches as a `provisional` one does, or,
  the main agent, its own lane with the names of where else to
  look and the count line,
  whatever else is live; every other caller as before, the reply saying
  why no record told it where the time rule cannot. The insert's stamp
  is unchanged. [ruled: D1240, D1241, D1242, D1243]
  Amended 2026-11-28, the insert: a row written through the tools on
  Claude Code is stamped at the call with the agent its call's record
  names (`call`, exact), so a subagent's note is in its own lane and its
  reply names it before any echo; the registry's reading stamps only a
  call with no record, its reply saying why, and the echo still
  confirms, winning where it names another agent (a field-check sign).
  A subagent the Agent tool's own result named is no workflow's lane,
  whatever its turn launches after. The record is also written beside
  the store of the session's project directory where the event's
  directory is bound to another. [ruled: D1350, D1351, D1352]
  Amended 2026-12-24, the session: where nothing tells the server its
  session exactly, as on Windows, where neither it nor a hook is the
  client's own child, the call's record names the session too, for that
  call and while it is fresh; the server never reads its parent's process
  number on Windows; and a note's echo sets its session first and its
  writer after, so a guess is put right whole and touches no other
  window's bookmark or chapter. [ruled: D1810, D1811, D1812, D1813,
  D1814] A note moved so says the checkout and the branch of its own
  session, and one whose own session no hook registered names no writer.
  [ruled: D1822]
- **Deferred, after the betas**: nothing of the beta.2 set remains
  unbuilt (references, the file-bound handoff, doctor per client, self
  registration and the subagent set all landed on 2026-10-08); what
  stays deferred is the remainder of the attribution program, group
  orientation (D168) among it. [ruled: D197, D191] The restore door for this store's own archives and
  demoted stumps, a distinct operation reading the archive from the path
  a tombstone records, is scoped after `beta.1`. [ruled: D222]


## The beta.3 subagent cut (interview of 2026-10-29 to 2026-10-31)

The second interview on the same corpus, rulings D279 to D323: the
journal serves agent orchestration as it is actually done, whether a
Claude Code session runs a long task as bounded subagent legs or a
main CLI of any of the three, Claude Code, Codex or Antigravity,
spawns headless workers of any of the three, with or without a harness
holding the run's loop. Three feature files carry it, `journal-legs`,
`journal-workers` and `journal-runs`, with scenarios in install,
reorientation and storage; the fence beside this file carries what it
declined. The ground every ruling rests on is the named assumption, not
a fact the build has proven: that treecontext stays as close as
possible a faithful journal of the session, with sufficient metadata
to say who contributed and to recreate the timeline; it reopens if a
ruling would have the store synthesize, rewrite or drop a row's
writer or moment (D283, a fence assumption whose reopening condition
the visionary ratified on 2026-11-01, D345).

- **Two doors, one contract.** A subagent spawned through Claude
  Code's hooks whose brief names a run and a key is a *leg*; a
  subagent with no brief or no key is a subagent exactly as today,
  registered at its start and summarised at its stop with no ask. A
  headless process, `claude -p`, `codex exec` or `agy -p`, spawned by a
  main CLI of any of the three or by a harness, is a *worker* through
  the *ticket door*: a ticket in its environment names its run, key,
  role, checkpointer and parent, declared by whatever spawned it and
  never discovered. Whatever spawns a worker through the ticket door
  is the library call or the `treecontext run` wrapper, and either one
  sees a missing checkpoint at exit and runs the worker once more,
  never twice, never when the store cannot be written; a worker that
  claimed a ticket with no wrapper gets no send-back and ends visibly
  without a checkpoint; a ticket a process minted for itself is read
  like any other, the store refusing nothing. A `claude -p` child
  with a ticket is a worker, never a self, the hook reads the ticket
  and writes no beacon. A worker is registered under the parent the
  ticket names, whatever CLI the parent runs; its rows sit in its own
  lane, stamped with its role as writer and its parent as declared,
  none of them in the parent's lane; it is retired at exit and its last
  output is the summary row the pointer names. [ruled: D288, D291,
  D293, D295, D305, D358]
- **The leg contract.** At its first moment a leg sees its brief and
  the checkpoint in effect under its key, and makes no query. The brief
  names who checkpointed the work it resumes and who will checkpoint
  at the end; a leg whose brief names another role as the checkpointer
  is never sent back. At its end the leg, or its designated
  checkpointer, writes the next numbered checkpoint under the key,
  superseding the one it started from. A leg that finishes with none is
  sent back once with the missing checkpoint named, never a second
  time, and never when the store cannot be written; a cut leg leaves
  its trail and the next leg of its role starts as a recovery leg. The
  main agent never writes a leg's checkpoint and the store never
  synthesizes one. The checkpoint to start from is the newest in
  effect under the key; two in effect come back as two, never a silent
  pick; every checkpoint names what it supersedes and what it rests on.
  A checkpoint is state, not history: one past 16000 characters is
  refused once with the shape asked for, and a second over-cap write
  by the same leg is accepted and marked, the cap a nudge the record
  keeps rather than a bound. The pointer to the summary row comes back
  every time, one line; there is nothing to opt out of. [ruled: D279,
  D280, D281, D284, D285, D299, D321, D359] Amended 2026-11-28: beside a
  return that comes before the leg's own stop the line says its summary
  row is not written yet and where it will be, never a row that does not
  exist, and only the client's whole `<agent-message>` envelope is such a
  return. [ruled: D1363] The gate's rulings sharpen it: a
  key the hooks door inferred from the role's newest brief never
  triggers the send-back, only a key the leg wrote under does [ruled:
  D326], a workflow's subagent under a brief included, its start naming
  who will checkpoint the key and that its first write under a key of
  the run makes that key its own [ruled: D1491, D1492]; a brief is in effect until a newer one for the same role and
  key supersedes it or its run closes [ruled: D327]; a hooks-door leg
  that is cut is known cut at its session's next start, resume or
  clear, as the hook already retires subagents left live [ruled:
  D328]; the store numbers a checkpoint when it lands, so two legs from
  one checkpoint never collide, a first moment carries both when two
  are in effect, and a checkpoint that names nothing as superseded is
  stamped from the leg's start, marked as the store's [ruled: D329,
  D331]; the pointer rides on the Agent tool's result, the subagent's
  own final message staying the platform's [ruled: D330]; a worker's
  re-run for a missing checkpoint is the same leg in the same lane,
  the second process recorded beside the first [ruled: D335]; the
  lookup reply carries the pointer to the return of the leg that wrote
  the checkpoint, or says it left none [ruled: D336]; and any end
  without a checkpoint, cut or not, is followed by a recovery leg,
  while a leg the store never saw start stops unasked [ruled: D334].
- **The store judges nothing; the trace is the control.** The store
  has no access control and gains none here: a writer it never
  registered, a self-minted ticket included, is refused nothing and
  checked for no identity. Every row such a writer leaves says when it
  was written, where (directory, worktree, branch as the door could
  read them), how (which door, and whether its identity was registered
  by a hook or declared by the writer), who (the writer stamp the store
  wrote and the parent as declared) and what; readers judge validity or
  filter, and treecontext never judges for them. [ruled: D293] A key
  whose newest checkpoint was written by someone other than the
  checkpointer the brief names comes back as the one in effect, its
  writer visible, with the reply, and the worker's first moment, saying
  in words that the writer is not the named checkpointer; nothing is
  withheld or re-ranked. [ruled: D296, D315] Nothing the subagent work
  adds needs a hand: a run nobody closed stays open and readable, a
  registration a dead host left live is retired when next noticed, and
  per-leg growth is the retention valve's; after installation the only
  hands a person puts on treecontext are an upgrade and a doctor run,
  for the installed life and not only the sprint's day. [ruled: D308]
- **Runs.** A run opens on its first leg's registration or by an
  explicit open, and closes when the harness or main agent declares it
  with a reason, recorded with who and why. With no model in the loop
  the harness asks by run and key together and receives the one
  checkpoint in effect with its writer, each leg as retired or live,
  and beside the checkpoint the run's facts: legs run, checkpoints
  under the key, the run's age, the sizes of the last checkpoints, and
  for each live leg its start and its last write. Separately, anyone
  with the store file reads the run's rows back in the order of each
  row's own moment, never the drain's, every row naming its writer and
  its moment and every leg its run, key and parent session, a captured
  row reaching the run and key through its leg's lane rather than
  carrying them itself. The grammar a checkpoint must satisfy, the
  timeout, the brake on spawning again and any human gate are the
  harness's; the store parses nothing. The rows a run is made of, the
  first-moment row, each checkpoint, each summary row and the run's
  open and close, are journal rows carrying the run and key, so an
  agent finds a run by time with no id in hand through the query it
  already has; a leg may open
  a run of its own, whose open names the outer run and the opening leg
  and whose opening leg's facts name it back, at any depth; a run is
  reconstructable whole however many stores its legs wrote into, a leg
  from elsewhere returning by the handoff into a handoff lane the run's
  facts then count. [ruled: D289, D301, D302, D309, D310, D311, D312, D354]
- **The agent's door to a run.** An agent asks for the checkpoint in
  effect, the run's facts and the leg's return through the eight tools
  and gets the harness's reply; it declares a run's open and close
  through them too. [ruled: D337] The carrier is a run-and-key lookup
  mode on the query tool and recognised open and close kinds on insert;
  no ninth tool. [chosen]
- **Phantoms.** Every worker registration records its process id, its
  host and the process's start moment as the operating system reports
  it. Whoever next reads the registry on that host retires a gone
  worker as a phantom with the moment it was noticed and by whom, never
  a guessed exit time, no checkpoint and no summary row; a process with
  that id and a different start is a different process. A worker
  registered on another host is left live and the reply says it cannot
  be checked from here. [ruled: D297, D317]
- **The first-moment row.** The ticket door composes a worker's first
  message from the brief, the checkpoint in effect with its number,
  writer and moment, and the spawner's prompt, and writes that first
  moment as the first row of the worker's lane: the prompt text with
  references to the brief row and the checkpoint row, never copies, so
  what the worker saw is reconstructable from the store alone. The row
  keeps a prompt of any size whole behind a bounded preview, carries
  the checkpoint's size, and evicts with its worker's lane as capture
  does, while checkpoints, summary rows and a run's open and close are
  agent-authored and stay protected. The run's default export, the
  skeleton, carries first moments whole and says in one line that they
  are the spawners' prompts as written; the whole form stays behind the
  secrets acknowledgement. [ruled: D298, D299, D300, D313, D318, D319, D360]
  At the hooks door the client caps what a hook may inject at 10,000
  characters, so the door injects the brief and as much of the
  checkpoint as fits, ends with the checkpoint row's id and the count
  left out, and the leg fetches the rest by export; treecontext's own
  line that a checkpoint is state, not history, is in every first
  moment at both doors. [ruled: D325, D332] The valve treats the row
  as capture: the session cap archives it with its worker's session,
  and over the byte budget it is demoted to its bounded preview,
  archived first. [ruled: D339] Chosen at the build (unit 7, 2026-11-01): a first-moment row, and
  the send-back row beside it, demote in the tool-bulk class, first,
  never with a person's words, which demote last; D339's "as it treats
  captured tool output" decides it, the row being the door's composition
  behind a tool-sized preview, its `role: user` only the leg's turn.
- **The faults, each visible.** A ticket the door cannot read whole
  registers the worker with what was read and the raw ticket text,
  never as a self; its first moment says its instructions were invalid
  and asks for one row and a stop, and a spawner that sees the fault
  first writes that row and spawns nothing. A worker whose ticket
  declares no way to write gets no send-back; its last output lands as
  its summary row and the leg ends visibly without a checkpoint. At the
  ticket door a store that cannot be read after the busy wait starts no
  worker and the spawner is told; through the hooks door, where the
  platform cannot decline a spawn, the leg starts cold and the gap is
  marked when the store is next written. An exit by signal, the
  harness's timeout among them, is a cut, never sent back; only a
  worker that exited on its own gets the one send-back, and that once
  per leg across both doors. [ruled: D292, D295, D303, D307, D314, D316]
- **Install and the client's idle compaction.** Install writes the
  client's idle-compaction key off when it is absent and the client is
  known to read it (Claude Code 2.1.290 and later), says so with the
  reason and where to turn it back on, never touches a key the user
  set, and below the floor or at an unreadable version writes nothing
  and says the setting is not applicable; doctor carries the setting
  on its own row. The compaction interaction itself, when and why the
  client compacts, stays with ccr. [ruled: D290, D304, D361] Where the client honors the key but has no /config row, between `2.1.290` and `2.1.301`, install and doctor name the settings line alone. [ruled: D338]
- **Electives (Phase 5½, 2026-10-31).** Every development and release
  dependency stays at its latest stable version at each release; a
  release with one behind is not ready. [ruled: D322] One store: a
  worker spawned for a project writes into that project's store, as a
  worktree session does today, and a worker elsewhere writes into that
  place's store and comes back by the handoff; no store per worker.
  [ruled: D323]
- **Open design item, under D320.** The subagent-start hook is handed
  the subagent's id and role, not its prompt, so the hooks door takes a
  leg's run and key from its role's newest brief, marked inferred,
  says the key is ambiguous and names the candidates when more than
  one brief is in effect, and lets the leg's first write under a key
  settle it. Whether a hook on the Agent tool call, the documented
  place the prompt is visible before the subagent exists, sharpens the
  inference is the build's to try; the behaviour above binds either
  way. [open; the ruling is D320]

## The beta.5 workflow cut (interview of 2026-11-15 to 2026-11-18)

The third interview on the same corpus, rulings D479 to D618 (the later ones are in the bullets below): a dynamic
workflow of Claude Code is journaled as one run in which every subagent
has a lane of its own, its result kept as its summary, every subagent
accounted for when the run ends, and all of it findable after a
`/clear`. Five feature files carry it, `journal-workflows`,
`journal-workflow-continuity`, `journal-workflow-briefs`,
`journal-workflow-reading` and `journal-forks`; the fence beside this file carries what it
declined, deferred and assumed. The interview stayed on Claude Code:
any work on Codex CLI or Antigravity CLI as the main client is
deferred (D596, D618). It was
probed before it was drafted, twice headless and once at the terminal,
and each ruling that named two branches took the one the probes
selected (D613, D614).

- **Two tiers of evidence, and only one bears load.** What the client's
  hook reference documents is the contract tier: the fields of the
  subagent start and stop events, a stop's list of what runs in the
  background, the failure event, a tool call's own events. What the
  client merely happens to write beside a run, a script's label, a
  subagent's prompt, which subagents an inner workflow started, the key
  that joins a stalled attempt to its retry, is enrichment: shown where
  found, read as unknown where not, and nothing depends on it. [ruled:
  D572, D611, D533, D527; the contract tier is the ruling of 2026-11-11
  the interview opened on, restated under D612] Six things the client does for a workflow and has not promised
  are held as named assumptions on the fence and watched in the field,
  the journal noticing from what it does and does not receive. [ruled:
  D612, D585, D1301, D1304] Where the documented rule cannot tell which of two open
  runs a subagent belongs to, undocumented signals serve as hints, never
  as load: the subagent stays in its own lane with its run "not yet
  known" until its stop event's transcript path or the client's run file
  places it, and is never put in a guessed run; both signals are named
  assumptions on the fence; a /clear's packet reads the run files of
  the lanes still waiting before it counts the open runs. [ruled: D668,
  D669, D670, D1370] A placed lane's
  rows all follow it into its run, and a run counts as "not yet known"
  only the lanes that began to wait while it was joinable; a lane every
  such run's whole file rules out stops waiting. [ruled: D704, D705]
- **A workflow's run is a run like any other, opened without a brief
  and closed by nobody's call.** It opens at the launch, lists its
  lanes, and closes when its result arrives; nobody closes it by hand,
  an agent, a harness and the developer alike. [ruled: D542, D543] It
  has four other endings, each read from the client's own events and
  never guessed: stopped with its session at an exit or a kill, stopped
  before finishing when the client no longer lists it, reopened by a
  relaunch, and carried across a `/clear`. A `/restart` is the same
  conversation going on and needs no rule for a workflow, the client
  refusing to restart while work runs in the background. The moment
  recorded for a stop or a death is the moment the journal noticed.
  [ruled: D519, D528, D615, D524, D489, D603, D1302, D1307, D1308,
  D1371] A run closes on the result
  of any of its launches; which run a subagent may join is read from the
  client's documented list of what runs in the background; a result
  whose status is not completed closes the run in the client's word,
  never as finished; a subagent of a named agent type that the script
  starts is a lane of the run, keeping its type name. [ruled: D677, D678,
  D679, D671]
  Amended 2026-11-28: a subagent registered under a session whose
  conversation a `/clear` moved on, after the link, goes with the line
  whatever started it, one the Agent tool started as a workflow's does,
  never a worker. [ruled: D1520]
- **Three outcomes for a subagent, and no settlement is final.** Ended
  with a summary, stopped leaving no summary, ended without a stop
  event; the journal gives no reason of its own and passes on the
  client's stated one as the client's. A subagent that
  acts again under the same id is live again in its one lane; a stalled
  attempt and its retry are two subagents, joined only as enrichment.
  [ruled: D536, D607, D608, D611] A lane from before beta.5 with no
  end on record is said to be so. [ruled: D1780, D1781, D1849] The client's failure event outranks its list: no
  later list brings back a subagent a failure named. [ruled: D702] The build registers the client's
  failure event, and install wires it (`StopFailure`). [chosen]
- **Every row stands on its own, and complete beats quick.** A row
  carries when its event happened, its writer, its lane and its run;
  any one agent's history is rebuilt by reading its rows in time order,
  lanes are laid side by side by their times, and no order is made up
  between two agents' rows of one instant. Under load the journal may
  be late and is never incomplete; what an agent chose to write comes
  first. Where the store cannot be written, an agent's own note,
  bookmark, chapter summary or checkpoint is refused and the agent told,
  so it writes it again; captured events wait beside the store in the
  order they arrived, and what cannot wait is a gap in its lane, whatever
  its kind: no order by kind decides what is given up. [ruled: D560, D563,
  D564, D587, D1300, D1461] The subagents' summaries are in the store at
  the result, each written as its subagent stops [ruled: D1463]; captured
  calls of the last seconds before a result or a headless exit wait in
  the store and become rows at the next drain of any capturing server
  open on that store, else when the next capturing one starts, each keeping its event's moment,
  nothing lost; nothing drains at the result or at the exit. [ruled: D672
  as D1490 amends it, D1182; D513, D514 not built]
- **The client events the hooks hold are the journal's, and only the
  reading build's.** No build's drain, old or new, journals a held
  event; held events leave with their session at the valve and count in
  the byte budget, the pending file beside an older store is cut and
  then gapped past fixed sizes, never dropped in silence; those no
  session takes with it are trimmed past the later of the oldest
  session kept and thirty days; a merge carries them, with the workflow
  launches, and a plain archive import restores those the importing
  store can place. [ruled: D673, D674, D696, D697] The valve keeps a
  workflow's launch that may still be running, and a reply held for a
  summary is cleared once the summary is written. [ruled: D698, D703]
  While an older server holds the store after an upgrade, every event
  the hooks would act on waits whole and is replayed in order by this
  build's drain once it has migrated the store, so the journal reads as
  if there had been no upgrade. [ruled: D706]
  A session's start says that an older treecontext serves the store only
  while a server holds it, never on the first start after an upgrade
  made with every session quit. [ruled: D1864]
  What waits is kept where the drain of `0.1.0-beta.5` does not look, and
  each event names the store schema it waits for, so an older drain leaves
  it; what no build here can take in is said, never waited on in silence.
  [ruled: D1865]
- **The store keeps what was seen; the words shown are worked out when
  read.** An outcome, "not yet ended", "never identified", "stopped
  before finishing", is a reading of the evidence a row holds, so a
  later release can change a word without rewriting a store for the
  word's sake, as this one does for a subagent once read as cut. Two
  steps do write to an older store at the upgrade, once and behind a
  backup, and each is ruled: naming the runs recorded as unnamed, and the
  first session waiting for that pass (D541, D548).
  [chosen; the visionary's "language should reflect what the current
  state is", D540] An old lane with no summary is left without one.
  [ruled: D1460] A store imported from another machine never changes who
  this store's own rows say opened or closed a run; its account is kept
  as the file's claim. [ruled: D1462] A run opened in a session the
  journal never registered reads "not yet known" unless that session's
  end reaches the journal or this store's own records later name who; the
  server noticing at its exit that its own client has gone is open for
  beta.6 as an improvement, not owed. [ruled: D1580, D1581] A workflow's subagent with no stop event reads "not
  yet ended" wherever it is shown. [ruled: D715] The doctor's label for
  a run the client stopped listing with no result is "stopped
  unfinished". [ruled: D712]
  A workflow run held only by import reads by the newest account of its
  state a file carried: of one exporting store's accounts, the one it
  exported last, and an export after the client's list named the run
  again is a new account; where no file carried one, the read says only
  the run's own export, made by the store the run ran in, makes one.
  [ruled: D1550, D1551]
- **Readers start from summaries and are told what lies behind them.**
  A session's own agent searches its own rows and its subagents'
  summaries; its reply names the trail that holds more of the words than
  any hit, and the entry that holds a rare word no hit does, and counts
  the lanes that have no summary, which it can list and walk. What is added to a conversation unasked, the
  packet and the line beside a result, is held under one size.
  [ruled: D553, D556, D538, D584, D1925] That an addition of exactly the limit is over it
  is held by the unit tests of the line and the packet. [ruled: D1382]
- **Settled during the build from the record (2026-11-19), ratified by
  the visionary (2026-11-20, D771 to D784).** A run stopped unfinished stays in the
  doctor's section while the store keeps it, and a row about briefs is
  not a second section about workflows. [ruled: D716, D717] The limit
  holds each addition on its own, all of a turn's within the client's
  cap; a result delivered twice gets its line twice; a result whose
  launch the journal never saw gets a line that gives no counts and
  closes nothing. [ruled: D718, D719, D720] A notification is read only
  from what the client alone writes, its head and its closing usage.
  [ruled: D726] A run's skeleton export keeps the summary rows.
  [ruled: D721] "Not yet ended" is on every surface that shows a
  workflow's subagent, and a lane that only waits for its run is said to
  be not settled and not yet known to be a workflow's. [ruled: D722,
  D727] The role "workflow-subagent" is matched exactly; a brief dated
  ahead of the clock says so; the packet bounds the lines of briefs and
  cuts their names. [ruled: D723, D724, D728] The doctor says what an
  unwired failure event loses for both kinds of subagent. [ruled: D725]
  The install record and the store bindings keep no lock file: each
  binding is a file of its own made by exclusive creation, and the
  install record a small SQLite database changed one transaction at a
  time; readers of many bindings read them file by file, with no
  moment that holds for all. [ruled: D970, D972, D974, D976] Doctor says
  when the record cannot be locked, when the bindings directory is
  writable by others, and when an older build still writes a frozen
  file; no process id is judged anywhere. [ruled: D977, D978, D979, D980]
- **Ruled by the visionary on 2026-11-20, each the option he chose in
  the interviewer's wording.** Of two results in one message the first
  is read, and the doctor notes a message that seems to hold more; a
  notification the developer pastes is read as the client's.
  [ruled: D730, D764] A field check finding clears once its signal works
  again, noting when it was last seen broken. [ruled: D744] A lane still
  waiting once every run it could join has ended is settled "ended
  without a stop event, run not known". [ruled: D745] A run's read
  inline carries pointers to summaries, a file every summary; the line
  for an unseen launch gives no counts. [ruled: D746, D765] The first
  session after the upgrade takes the pass's notice when its held start
  is replayed, and the packet's upgrade line counts every event that
  waited, however it was held. [ruled: D747, D759] The packet never
  prints a client's "running" and passes on any other status word as the
  client's. [ruled: D749] Rows of one instant carry a sequence number
  given at capture; a note is never folded into a row whose writer is a
  guess. [ruled: D752, D753] A finished run's captured calls are
  archived whole, first, under byte pressure. [ruled: D755] The export
  tool's session read stays; the doctor's session-ends row counts only
  sessions of this release on. [ruled: D756, D757] A close of a run
  already ended has a short refusal of its own. [ruled: D760] The skip
  sentence names the workflow start lines; the unreachable closing
  sentence beside results goes; an Agent-tool subagent stays "live"
  where a workflow's is "not yet ended"; older runs are named only on
  narrow evidence; the search's parameter names stand. [ruled: D761,
  D762, D763, D766, D767]
  A session start that meets a locked store is held and replayed with
  the outage's other events, so its registration and its link to the
  session before it are kept (2026-11-21). [ruled: D794]
- **A fork is linked by evidence, never by a guess**
  (`journal-forks`). A `/branch` is known by the prompt id its start shares
  with the original's end; everything the original had open goes with it,
  a subagent the resumed original starts again goes back as one lane, and a
  `/clear`'s events are never read as a fork's. A fork's start waits behind
  its origin's waiting events as a `/clear`'s does, and every reader walks
  the `/clear` successors the same way. [ruled: D860, D862, D885 to D907,
  D1040, D1050, D1065, D1140, D1141, D1155 to D1158]
- **The fix round (2026-11-24 to 2026-11-27).** The install record's marks
  (D1080 to D1084); a store made writable again records again: a same-user `-wal` or `-shm` file left at the read-only mode is given the store file's own mode before a read-write open (D1090); a
  stop's list judging nothing while no launch is open (D1100); two turns
  with the same words are two rows when a developer turn came between them
  (D1101, D1175); two prompts of one turn that wait beside the store are kept apart, by id and text (D1150); the shared
  temp place trusted only if it is yours (D1151); tool-written rows
  following the client's process marker (D1170); events at a result or an
  exit become rows at the next drain of a capturing server open on the
  store, else at the next capturing server's start (D1182, D1490); one temp home for the
  whole test run (D1190). [ruled: D1080 to D1084, D1090, D1100, D1101,
  D1150, D1151, D1170, D1175, D1182, D1190]
- **Upkeep is owed to a signal, never to a calendar.** Probes are run
  again and payloads recorded anew only when the field check or a user
  reports something; no client is held at a version. [ruled: D572]
  Every payload recorded from a client is read and scanned for private
  identifiers before it is committed. [ruled: D577] The README says
  which of the client's behaviours are assumed and which documented,
  and that workflows with no brief are supported. [ruled: D578]
- **How the contract is bound.** A scenario whose Given says what the
  client did is bound from a payload recorded from the client, never
  from one written by hand; where no recording exists it stays unbound;
  a recorded payload repeated keeps its agent id and is the same
  subagent acting again, so it never stands for a larger size. Small
  sizes are bound from real recordings; scale beyond them is best effort,
  attended to here (bounds, indexes, no scan per row) and not held by
  contract rows, and a field report reopens it. [ruled: D634, D664,
  D665, D1582] A scenario made smaller to a recorded size with no row of its
  own is listed for the owner's read. [ruled: D693] The order in which the journal writes is
  shown by what a reader finds, never by a claim about the order
  itself. [ruled: D654] Where a scenario says a row or a line is
  marked, the build fixes one literal for each mark in the design tier
  and the binding asserts it. [ruled: D655]
  Which recorded session holds each case of the reading, continuity,
  briefs and fork features is ruled row by row, a session typed by a
  script counting as a recording. [ruled: D1223, D1325, D1326, D1327,
  D1328, D1329, D1331, D1332, D1334, D1335, D1336, D1337, D1338, D1420]
- **Electives (Phase 5½, 2026-11-18).** Every development and build
  dependency at its latest stable version for the release, as for every
  release. [ruled: D322, reaffirmed by D605] No requirement on the
  database or the store beyond what is in use, Node's built-in
  `node:sqlite` and the one store file; writing each row at once with
  no shared lock, and holding rows in memory, are ideas for a later
  state and bind nothing here. [ruled: D606]

## The ruled structure, indexed

Every structural ruling in the docket that the prose above does not
already cite, one line each in the docket's own words, so the design
layer carries the whole ruled shape and the docket lint can read it.
Added 2026-10-07 when this file moved beside the corpus (D200); the
index is a transcription, not a new decision.

- the single-author session structure is a ranking signal: time, turn sequence, and role rank, they do not merely filter [ruled: D6]
- the surfaces the agent reads are first-class product: tool descriptions, hooks, the session-start reminder, and the `AGENTS.md` block teach the protocol, and the platform payload shapes are pinned [ruled: D8]
- an attachment is journaled as a stored description plus a URI reference to the pdf, image, video, or audio; the bytes stay out of the store [ruled: D10]
- the platform-independent capture surface lives in the library: events from any platform journal identically through the staging surface, while the capture feature pins the reference platform's payloads [ruled: D16]
- a media entry is an event, not an asset: exactly one reference per entry, several attachments are several entries, the same file attached twice is two entries, a repeat sighting is a new event, and drift detection is a hash-in-metadata convention, not a store mechanism [ruled: D26]
- tool schemas describe only what the backend does; a schema that still described subtree drilling, multimodal retrieval, or dense fusion after the tree era is a defect [ruled: D39]
- an adaptive result count over a fused ranking returns the budgeted count and discloses that no cutoff was found, rather than inventing one [ruled: D44]
- authored text, user and assistant, is indexed in full: the old character-prefix caps cost measurable recall, and only tool output keeps a bounded index reach [ruled: D47]
- trust tiers at the tool surface: a read-only server exposes only the reading tools, a contributor adds but never removes, and merging and reliance bookkeeping are full-trust writes [ruled: D50]
- install detects what exists, shows a dry-run plan, merges rather than clobbers, registers where the agent itself reads, and doctor diagnoses honestly with fix commands; uninstall reverses the wiring and never the record; the summary names every hook event of the block install writes; on POSIX each hook command execs its wrapper, so the hook's parent is the agent's own process; Claude Code's settings and skill are written and read in the directory it reads its user configuration from, `CLAUDE_CONFIG_DIR` where that is set; uninstall writes a settings file as install does, a link kept a link and its mode as it was; a settings shape neither can work with is refused before anything is changed, and a hook script goes only once no settings file names it; a hook command is treecontext's by the program it runs, and a line of the developer's that names treecontext's hook is kept and said, in every client's hooks file; no hook of another tool's is removed, changed or moved, whatever its name or its command says; where such a hook takes the place of treecontext's answers or refuses its calls on Claude Code, judged from what the client reports, doctor gives the developer the ways to choose and one session start says so once on a machine; doctor calls the hooks installed only where a settings file the client reads runs them, and grades as treecontext's only a command that names one of its scripts; an install that could not wire an agent never says it is complete, one over an install that is already right writes no file, and a script or settings file that changes is replaced whole; a file that does not parse is set aside under a name nothing holds, and the run names it; a file install writes whole that may hold the developer's edit is copied under the store's home before it is replaced, and the run, a dry run too, says where, and is left as it was where no copy can be made; an uninstall with no install record names what only a record could take back [ruled: D51, D250, D251, D1440, D1540, D1544, D1852, D1853, D1854, D1855, D1856, D1857, D1858, D1859, D1877, D1878, D1879, D1762, D1890, D1891, D1892, D1895, D1896, D1897]
- near-universal query tokens are pruned for speed and never at the cost of a discriminative hit: pruning applies only above a corpus-size floor, a query of only pruned tokens still matches, and small corpora are never pruned [ruled: D54]
- recency fusion is the served default at the MCP surface at weight `0.5`, amended 2026-10-10 to `0.25` on the mature-journal arm's recency sweep (D273), fused as a rank list, never a score formula; the library default stays zero, an explicit zero opts out, and the default is never applied to adaptive queries or non-relevance orderings [ruled: D56, D273]
- the first hook on a fresh install captures without waiting for a server: a hook may mint the store it binds, applying one definition of fresh and the full migration ladder; a store holding rows is never migrated by a hook; a second starter waits and finishes the ladder [ruled: D58]
- schema changes never eat a store: every migration on the ladder runs behind a backup taken while store and backup are twins, and only an unwritable store refuses; this replaces the earlier additive-automatic, destructive-opt-in split [ruled: D59]
- every migration run copies the store aside before any pending migration, additive as well as destructive, and verdicts that copy by containment, every row the backup holds present in the migrated store and none fewer, like any other backup; only an in-memory database is exempt [ruled: D256]
- a migration first takes a fresh copy of the store as it is; a valid copy already beside the store that holds the same is kept, and one that does not (an earlier run's, the store written since) is moved aside under an earlier name with its verdict, never deleted, while the fresh copy takes the name in one step, so a migration never runs without a copy of the store as it is and the name is never empty; the doctor lists each set-aside copy, and only `stores rm` and `stores prune` remove one, with its store [ruled: D1160, D1161, D1162, D1164, D1561]
- migration 045 is safe to apply twice: its capture-number pass drops the unique index first and builds it again after [ruled: D1163]
- a destructive migration backs up while store and backup are twins and records a completion verdict at migration time; the count-at-sweep-time content check is superseded, because eviction makes it refuse forever for a healthy store and later captures mask migration loss [ruled: D60]
- the backup sweep is manual and opt-in: it deletes only backups with a verified verdict, refuses failed or missing verdicts and labels each refusal, verifies every generation independently, and one confirmation covers the whole run because safety lives in per-item verification [ruled: D61]
- when the completion comparison after a migration fails, the store still opens: refusing would undo nothing and brick a store whose backup sits beside it; instead it warns loudly at migration time naming the backup as the intact copy and records the failed verdict, so doctor is never the first place a user learns their migration lost data [ruled: D64]
- prune honors the same spare rule as removal: verified backups go with the stray, failed or missing-verdict backups are spared as shells, and doctor reports the orphan; nothing in this tool deletes the only intact copy of a store's data [ruled: D65]
- when a backup's verdict is success but its live store is gone, the sweep still refuses, with the distinct reason "orphaned verified backup" naming the removal command as the reclaim path; removal reclaims the shell explicitly and labels it an orphaned verified backup, never a spared live rollback; doctor names the exact reclaim command [ruled: D70]
- fix all eleven: the removal dry run on an orphan shell names the directory it would remove; a mixed shell is a bound scenario where removal takes the orphan, spares the rollback, and exits success while a rollback-only shell keeps its refusal exit; the sweep removes a verdict sidecar whose backup is gone; doctor's reclaim advice is honest about addressability [ruled: D71]
- a bare store name that would create a store and fails the addressability check is refused at creation only; opening an existing odd-named store keeps working, so no lockout on upgrade, and paths pass through untouched [ruled: D72]
- capture rows are attributed to their namespace in staging before the release, so isolation holds on the capture side and not only at query time [ruled: D78]
- the operations exit contracts are bound: the removal exit asymmetry, the sweep's partial-completion exit per trigger with the self-healing stranded-sidecar non-trigger, prune's dry run, and doctor's backup advice carried in the fix channel [ruled: D84]
- a curated row is attributed to the exact session that made it from the store's own capture echoing its tool calls; a guess never outranks evidence and a missing echo never invents an id [ruled: D86]
- user backups are invisible to the store listing and doctor, which count only migration backups by exact filename, and the size column stays database-only because the write-ahead siblings are transient [ruled: D88]
- Windows namespace attribution goes into the identity program before the release candidate: the drain publishes a session-keyed namespace annotation from exact echo evidence, and hooks resolve by the session id their payload carries [ruled: D90]
- silent identity succession is a defect: a project's binding key changing under it must never orphan the journal; succession is announced, ambiguity fails closed, past splits are detectable and repairable without data loss, and the full three-part program of succession, a doctor detector, and store merge goes in before the release candidate [ruled: D92]
- the ratified session-first rung order is restored: the session rung is causal and a session id is never recycled while the pid file is structurally shared, so the session-keyed annotation outranks the pid rung; the mid-session relaunch counter-case is accepted as a disclosed, self-healing residual [ruled: D95]
- treecontext offers to write the pane wiring into the reader's own configuration itself, because a reader that survives a typo by drawing nothing makes every mistake invisible; pulled into the release line after no closed-beta tester got a pane by hand-naming paths [ruled: D98]
- the sidecar is a post-charter surface, not charter detail (h): pane files on disk beside the store, pure data conformant to the reader's pane contract; the renderer never runs treecontext's code, stale health never reads as an all-clear, only the drain owner writes a pane and rewrites it on every drain, and a drain that fails confesses [ruled: D102]
- all six client integrations stand, Cursor included: Claude Code, Gemini CLI, VS Code, Codex, Cursor, OpenCode [ruled: D104] — noted 2026-11-09: Gemini CLI retired as an archived platform (D399), Antigravity CLI its successor in the agent table (D383) — noted 2026-10-08: the VS Code and Cursor adapters are in source and unwired; the installer writes nothing for those two clients, which read the Claude settings file (D226)
- version skew is stated policy: stores migrate forward, the oldest supported store version is named per release, a store with a newer schema is refused by name, and in mixed-version lanes the laggards refuse until upgraded [ruled: D116]
- an append-only access log is ruled in and not built: more data is better forensics later, and a performance cost is optimized only when it appears [ruled: D125] — deferred by the fence [ruled: D203, D267]
- an agent registry exists, one record per agent lifetime, so a row needs only an agent identity and the rest is a join [ruled: D126]
- a subagent restricts its search through an option on the query tool rather than through a namespace; treecontext offers the flexibility and a project's `AGENTS.md` documents the workflow [ruled: D127]
- the access log, when built, and the agent registry are two tables, not one: the registry is one row per agent lifetime and joins onto rows, the log is one row per read event and will need its own retention [ruled: D128]
- namespaces stay as they are, the hard boundary between separate processes, and are not extended by this program; documented as an advanced, process-level lane [ruled: D129]
- the store-byte budget default rises from `64 MiB` to `128 MiB`, and both the budget and the session cap become operator-settable per store through a key in the config file; subagents multiply a session's content without multiplying the session count, which is what the old sizing did not anticipate [ruled: D141] — amended 2026-11-19: the default rises again, from `128 MiB` to `256 MiB`, now that agents write to the store [ruled: D687]
- the build item of D141 lands: a `128 MiB` default, the config file's `retention` table with `max_store_bytes` and `max_sessions`, a project's `./treecontext.toml` ahead of `~/.treecontext/config.toml`, the project file found at the root the store binding resolves, both passed to every store handle serve opens, an entry safety net of two hundred per configured session, reported by status, and an over-budget warning that names the key and the file [ruled: D255] — amended 2026-11-19: a `256 MiB` default, the discovery clause as D419 has it [ruled: D688]
- a merge from a namespace is idempotent by identity: every copy carries a pointer to the source entry it came from, a repeated merge consults that pointer before the content predicate and adds nothing for an entry already carried across, and the merge counts disclose the already-merged class as its own number [ruled: D144]
- a dead peer earns a swallowed write or a shutdown, never a storm; a server serving a client writes its diagnostics to its log file under `~/.treecontext/logs/` only and keeps its stderr for warnings, errors and fatals, because the client records every stderr line as an error; `--debug` stays wired, the log file stays what `doctor --dump-logs` reads, and a hook keeps its diagnostics on stderr [ruled: D258]
- the design document's canonical home is `features/DESIGN.md`, beside the fence, the ledger and the docket, where the docket lint reads it; the root `DESIGN.md` becomes a one-paragraph pointer to it [ruled: D200]
- captured tool output ranks like assistant prose: the default role weights are user `1.0`, curated note `1.0`, assistant `0.25`, tool `0.25`, amended 2026-10-10 to `0.1` on the mature-journal arm's sweep (D272), so directives and curated notes outrank the tools' chatter and captured tool output ranks below assistant prose; a weight below one never hides a row, and `role_weights` still tunes each query [ruled: D260, D272]
- what a row's words are searched at follows who wrote them, not which door stored them: what the client delivered as a prompt, and the store's own notices of what it archived and of a run's open and close, at the weight of captured tool output; a subagent's or a worker's summary at the weight of an agent's prose; a gap warning, and a run's open or close an agent wrote through the tools, at a curated note's; another session's message at the developer's; an additive migration puts right the rows a store already holds, its text untouched, and any doubt about whose words an old prompt is leaves it the developer's, one an import or a merge brings in later among them; a kind a note gives itself ranks nothing; the search tool's words on `role_weights` name the reports, the notices and the summaries each weight covers [ruled: D1823, D1824, D1825, D1827, D1829]
- what a search's page holds is decided in one place: one table of the numbers that shape a page, each beside the row that rules it, and one function from the candidates in lexical order to the page, its stages in one order (recency fusion, the adaptive count, chapter over bookmark, the cut, the seat, a listing by time, the namespace weights); every caller of the search is named with the table it gets, the query tool the served one, the library the same with recency off, a page of five and no window; a subagent's report has a weight of its own there, equal today to an agent's prose and read from the row's own marks, with no column and no migration; what makes an entry eligible is assembled once, for the search, the seat and the reply's aside alike; a measurement tries a number by handing the search another table [ruled: D1915, D1916, D1917, D1918, D1919]
- a change to what a search's page holds is judged by comparing two rules, or one rule over two copies of a store, through the search's own code, on kept copies of real journals that stay on the developer's machine; the instrument reports counts, entry by entry and set by set, and gates nothing; the synthetic arm holds a report and a seat [ruled: D1920, D1921, D1922, D1923, D1924]
- beside its hits a search's reply to a session's own agent in its checkout's lane names where else to look and counts no match: a helper's lane, a worker's among them, where an entry of a trail the search left out holds more of the words searched for than every hit; then the best entry holding a word that no hit holds, where the word is rare in the store (one entry in ten at most); the orientation search's own words count for nothing, and where neither case holds the reply says nothing of the trails [ruled: D1925, D1926, D1927, D1928, D1929]
- over the byte budget room is made in three classes, each oldest first: captured tool output and the doors' own capture, then what the client delivered, then the conversation; curated notes and a run's rows are never shrunk [ruled: D1826, D1828]
- the store's own capture of a treecontext tool call is stored in full and still serves attribution and the writer heal, but enters the search index by its arguments at most and never by results or inserted content, a query, insert, export or status echo by its tool name alone; nothing is indexed twice, and an additive migration re-indexes the echoes a store already holds [ruled: D261, D269] — 2026-12-24: Antigravity CLI's echoes, journaled under its own tool, follow the same rule by the tool their input names, any doubt at the tool line alone, those a store holds re-indexed [ruled: D1792]; the tool is read from the call's whole input and never from its reply, and a call the size limit shortens later is not judged again [ruled: D1795]
- a call Antigravity CLI's transcript says failed, in the words agy writes for one, a server's refusal among them, is classed an error by its text [ruled: D1794]
- the handshake keeps its second session-start step, the orientation query, described as recovering the thread around the resume pointers, and its search paragraph states the ranking order as it is; no orientation parameter is added [ruled: D264]
- a server older than the store's schema steps aside: each drain tick re-reads the schema version after taking the lease, a newer store makes it release lease and claims, warn once and stop ticking, its tool calls reply that the store was migrated and the session should restart, hooks keep staging, and doctor names a staging row whose attempts far exceed the ceiling with its claimant [ruled: D265]
- a captured tool event's input and output are stored as text, a line a line and a tab a tab, when the client hands them over as an object; an event captured before this rule keeps its stored text [ruled: D270]
- the bench detector flags a nonzero change over a zero standard error; the bench reports and never gates [ruled: D271]
- doctor on a machine with nothing wired says so in one line and names `treecontext install`; the README's install section is the two commands as one step [ruled: D276]
- the database driver is Node's own `node:sqlite`, one driver and no native dependency, behind a Node floor of `>=24.16` the manifest declares and doctor reads; doctor's database row names the SQLite the running Node carries and that FTS5 is compiled in, read by opening a database; install chooses an interpreter that meets the floor and runs the package; the library door is one opener taking a file path or a `DatabaseSync`; a dual driver and a Node 22 floor are declined [ruled: D278]

## Reading order

| To understand… | Read |
| --- | --- |
| What the product promises | `features/*.feature` (start with `journal-recall`) |
| What it refuses to do, and why | `features/OUT-OF-SCOPE.md` |
| How it works mechanically | [ARCHITECTURE.md](../ARCHITECTURE.md) |
| The multi-user model | `tests/server/design/store-as-arbiter.md`, then `multi-user.md` |
| The security contract | [docs/security.md](../docs/security.md) |
| What 0.1 promises | [docs/what-0.1-promises.md](../docs/what-0.1-promises.md) (the owner's statement of 2026-12-27, D1930); the charter of 2026-08-12 is historical |
| The spec methodology | `tests/journal/README.md` |
| Session identity (and its v2) | [docs/session-identity.md](../docs/session-identity.md) |

## Changelog

*In date order, oldest first; entries of one day in commit order.
Reordered 2026-10-08 at the audit's correction pass; before that the
newest lines had been prepended out of order.*

- **2026-08-15** — authored in one sitting alongside the v2
  session-identity program.
- **2026-08-24** — first reconciliation against the build, from the
  initial `/audit` field run's findings
  (`docs/review-2026-08-24-audit-run-1.md`): the store-as-arbiter
  decision now carries amendment 8 (same-namespace servers serve
  alongside; the refusal they replaced was retired by ratified work,
  not drift), the dedup sentence names database constraints rather
  than one mechanism, and the trust model states the file-mode
  contract `docs/security.md` actually makes instead of an
  unscoped "everything `0600`/`0700`".
- **2026-08-27** — second reconciliation, from the second `/audit`
  field run (@ 667410e): accounts for the three programs the doc had
  not yet absorbed — the MCP-SDK-v2 server split and the bindings-file
  write lock (rc.4, 2026-08-25; both verified consistent with
  decisions 1 and 2), and the executor migration + mega-runner
  extraction (2026-08-26: gnt 0.11.0 is sole linter and executor
  corpus-wide, step bodies live in per-feature definer modules, and
  decision 3's guard list above now names the guards that exist rather
  than one that retired).
- **2026-09-28** — `[ruled: …]` tags added at the docket backport; the
  ids name entries in `features/DOCKET.md`.
- **2026-10-07** — moved to `features/DESIGN.md` (D200) and extended
  with the hackathon re-cut: the ruled constraints of D145–D202 and the
  builder's chosen means beside them; the root file is now a pointer.
- **2026-10-08** — chunk 1 of the beta.1 build records its chosen
  means (config keys, command, rank factor, thresholds, handoff keys).
- **2026-10-08** — the /clear session-id correction (D216) and the
  builder's thresholds (D217), from the chunk-1 review.
- **2026-10-08** — the copying-client bullet follows D208 (the copy
  behind the experimental flag), raised by the chunk-3 builder.
- **2026-10-08** — chunk 2 of the beta.1 build records its chosen means
  (the handoff marks, the claims key, the handoff lane, the identity
  order), D218-D220; corrected after its review (D221-D224): pointer
  state is a claim, the curated index leaves handoff lanes, the export
  head names its sender, and the restore door is deferred.
- **2026-10-08** — chunk 6 (beta.2, doctor per client) records its
  chosen means (row clause, detection markers, the copy and its
  consistency rule, the VS Code setting read) under D225. Noted at the
  correction pass: the same commit (6502f47) also wrote the bullet's
  closing sentence on VS Code and Cursor, which rests on D226.
- **2026-10-08** — references and lanes (9b7023a, recorded at the
  correction pass; the commit added no line): the chosen-means bullet
  for `metadata.refs`, the `node_refs` reverse index of migration 026,
  the one-hop referenced-by block and lane-following supersession,
  D227 and D228; the Deferred bullet narrowed to "the rest of the
  beta.2 set".
- **2026-10-08** — chunk 4 of the beta.2 build records its chosen means
  for the file-bound handoff (the export forms, the head, the path rule,
  the shell commands, the overwrite guard), D229-D234. Noted at the
  correction pass: the same commit (964dc82) rewrote the Deferred bullet
  to say the file-bound handoff had landed in chunk 4.
- **2026-10-08** — self registration, writer stamps, worktree self and
  subagent trails (c18435c, its merge 5ba6156 and 95c2a55; recorded at
  the correction pass, the commits added no line): the chosen-means
  bullet first written at c18435c was rewritten substantively at
  95c2a55 — the stamp sources renamed to `self`, `concurrent`,
  `provisional` and `ambiguous` with the drain's `echo` making them
  exact, the disclosed background-subagent residual dropped, the
  reversal rules for a row the echo moves across lanes added, and a
  bookmark retiring only its own lane's previous one; the merge
  rewrote the Deferred bullet to say nothing of the beta.2 set remains
  unbuilt. D235-D245.
- **2026-10-08** — publication generalization and the package rename
  (43e1519, b7c0d73, 05a453f): no text of this file changed; recorded
  so the trail accounts for D246 (the record names no private project
  or person, both chain heads kept), D247 and D248 (the npm package is
  `treecontext-mcp`, the wrappers search under both names, the npx
  form names the package).
- **2026-10-08** — the live-probe fixes (a077ed6): the D51 line of the
  ruled index adds the install summary naming every hook event and the
  `exec` hook command on POSIX, D250 and D251; D249, the stop hook
  capturing the payload's own message, changed no text here.
- **2026-10-08** — the audit's correction pass: the self bullet names
  `session_registry` (D235) with a dated note; the references bullet
  says the server stamps `_writer` (D240) and bookmark supersession is
  per session per lane (D241, D245), with a dated note; the packet's
  closing line records the D187/D198 settlement (D252); the re-cut
  header records the beta.2 set built into `0.1.0-beta.1` (D253); the
  duplicated "effectively off" sentence is removed; decision 2 also
  cites N2's own rulings D118, D171, D175 and D179; the group
  orientation sentence is marked deferred (D209); the D104 index line
  notes the unwired VS Code and Cursor adapters (D226); this section is
  put in date order.
- **2026-10-10** — the beta.2 recall cut ruled (D260 to D277) after the first beta tester's feedback: tool text and echoes down the ranking, bookmarks findable in a mature store, the client's internal agents marked, the stale server stepping aside; four ruled-structure bullets added here and the checkpoint and subagent bullets amended.
- **2026-10-11** — the database driver switch ruled (D278, amending D51): `node:sqlite` in place of better-sqlite3, a Node floor of `>=24.16`, one library opener, the dual driver and the Node 22 floor fenced; one ruled-structure bullet added here, the first chunk of `0.1.0-beta.3`.
- **2026-10-31** — the beta.3 subagent cut ruled (D279 to D323, interview 2026-10-29 to 2026-10-31): legs, workers and runs; three feature files and scenarios in install, reorientation and storage; electives D322 (dependencies at latest stable) and D323 (one store); this section added; the structural index gains no line, since the section cites D293, D308 and D321 itself.
- **2026-10-31** — post-draft pass (D324, interactive gate): the beta.3 section's citations corrected (D289 split by trigger, D291 and D293 on the producers, D295 and D299 added, D283 stated as the assumption it is).
- **2026-10-31** — the interactive gate's rulings (D325 to D339) folded in: the hooks-door cap, inferred keys, brief lifetime, cuts at the hooks door, numbering and supersession, the pointer channel, the re-run, the lookup's return, the settings line, the valve's treatment of first moments; one chosen carrier for the agent's lookup.
- **2026-11-18** — the beta.5 workflow cut ruled (D479 to D618, interview 2026-11-15 to 2026-11-18, probed headless and at the terminal before drafting): a dynamic workflow as one run with a lane for each subagent; four feature files; electives D605 (reaffirming D322) and D606 (no store requirement beyond `node:sqlite`); this section added, citing the structural rulings D577 and D578 and the rulings its bullets restate.
- **2026-11-18** — post-draft pass (D617, interactive gate): the beta.5 section's citations corrected after the decisions review: restated rulings tagged `ruled` and no longer `chosen`; a `/restart` no longer said to carry a run; the three steps that write to an older store at the upgrade named (D541, D548, D558); the wider deferral of the other clients cited (D618).
- **2026-11-18** — the interactive gate's rulings (D621 to D659) folded in: how the contract is bound (D634, D654, D655); the run's endings, the result line and the packet each restated whole in the docket (D639, D642, D643).
- **2026-11-19** — the build's rulings of the day entered (D664 to D691): sizes bound from real recordings and extremes declined as contract rows (D664, D665); undocumented signals as hints and the two-runs join (D668 to D670); named agent types as lanes (D671); the drain at a headless exit (D672); the interviewer's gate rulings on held client events and on a run's close and membership, ratified (D673 to D686); the store-byte budget default to `256 MiB` (D687, D688). The "How the contract is bound" bullet restated; a held-events bullet added; the D141 and D255 index lines carry their amendments.
- **2026-11-19** — the visionary's second set of rulings of the day entered (D692 to D715): D688 ratified; three rules the build had made and five gate rulings ratified (D696 to D711), the held-events bullet restated with them and the upgrade's window added; the doctor's "stopped unfinished", the join signals watched, the named type's start line and "not yet ended" (D712 to D715). The build's own resolutions and decisions entered as the interviewer's, awaiting ratification (D716 to D729), in one bullet of their own.
- **2026-11-20** — the visionary's run-through of the questions still open entered (D730 to D787): D716 to D729 ratified (D771 to D784), their bullet retitled; the rulings of the day in one bullet of their own; the amendments of D522, D556, D643, D509, D586 and D314, and of the eight rulings whose outlines became plain scenarios (D732 to D740), need no line here, their bullets citing what they amend.
- **2026-11-21** — the visionary's approval of the read list and his eighth set of rulings entered (D788 to D800): D603, D560 and D589 restated to the approved scenarios; the held start of a named type, the pass notice and ruling 16's edges restated as built; a session start held through a locked store added to the rulings' bullet; D737 ratified.
- **2026-11-23** — the install record and the store bindings keep no lock file (D970 to D980): the rulings' bullet cites them.
- **2026-11-26** — the fix round's backup rule (D1160 to D1164): two ruled-structure lines, a migration's fresh copy first and migration 045 safe twice.
- **2026-11-27** — the beta.5 section brought to the build's head: the fork unit and the fix round's rulings entered (D860 to D907, D1040 to D1190), `StopFailure` wired (D607), the held calls at a result or exit restated as D1182 fences them (D672, D513, D514), and the metapackage line says its plan is historical.
- **2026-11-28** — the debt rounds' rulings cited (D1223, D1325 to D1329, D1331, D1332, D1334 to D1338, D1382, D1420): the two sentences added to the lines on what is added unasked and on how the contract is bound; no constraint changed.
- **2026-11-28** — Claude Code's config directory (D1440): the install line says install writes where `CLAUDE_CONFIG_DIR` puts Claude Code's settings and skill; D51's constraint, carried out where it was not.
- **2026-11-28** — the owner's rulings 1 and 5 of the held rows (D1490 to D1493): the line on the held calls at a result or an exit says they become rows at the next drain of any server open on the store, else at the next start (D672 as D1490 amends it); a briefed workflow subagent is sent back for its checkpoint only once its key is its own, as `D326` has a leg (D1491, D1492), and the scenario of sixty-four reviewers sent back once each is struck (D1493). No constraint changed.
- **2026-11-29** — a developer's hook that is not a command (D1540): the install line cites it; D51's merge, carried out where it was not. No constraint changed.
- **2026-11-29** — the packet's newest turns are the developer's own (D1570): the re-orientation line cites the row that leaves the client's envelopes (a task notification, an Agent-tool subagent's report) out of the turns and the rounds; no constraint changed.
- **2026-11-29** — the text a session start adds after a compaction (D1571): its "Recent user messages" leaves out the client's envelopes that D1570 marks, as the packet does; cited on the re-orientation line beside D1570; no constraint changed.
- **2026-11-30** — a subagent's report is cut at its closing tag at column zero (D1663, amending D1570): a report that quotes its own closing tag stays the client's; the re-orientation line cites D1663 beside D1570; no constraint changed.
- **2026-11-29** — the owner's narrowing of the last held row (D1580, D1581): a run opened in a session the journal never registered reads "not yet known" unless that session's end reaches the journal or this store's own records later name who, the server's notice at its exit open for beta.6 and not owed; a size made smaller with no row is listed for his read, as D693 has every rewording of a literal listed (D1582 is the one the second gate found); the held calls become rows at a capturing server's drain, as the second gate's reader found the build does (D-words-6). One constraint narrowed (D1580, on D1462's), none other changed.
- **2026-12-03** — a task notification ends at its closing line (D1754, amending D1669) and the client's tags are catalogued as a test (D1755): the envelope constraint in the journal's capture section says so; no other constraint changed.
- **2026-12-03** — a message another Claude session sent is that session's (D1767): the envelope constraint in the journal's capture section says so; no other constraint changed.
- **2026-12-03** — the journal leftovers of beta.6 batch 2 (D1772 to D1774, the owner's rulings of the day): the tool surface says a delete of an id the store does not hold says not found; the envelope constraint says a notification with no task id is the client's in its builder's shapes and that the text after a compaction lists another session's message apart; no other constraint changed.
- **2026-12-24** — the orientation page's last place goes to the newest live plan (D1776, amending D374, the owner's ruling of 2026-12-02; D1777 for what the ruling left to the build): the lane-search constraint in the orchestration section says so; no other constraint changed.
- **2026-12-24** — a resume pointer is named by its writer's kind word in status and the packet's opening line (D1788, amending D158, the owner's ruling of 2026-12-02; D1789 for what the ruling left to the build): the two-kinds-of-checkpoint constraint says so; no other constraint changed.
- **2026-12-24** — Antigravity CLI's echoes of treecontext calls (D1792, the owner's ruling of 2026-12-02; D1795 for
  what the ruling left to the build; D1793 and D1794, defects the recordings of the day found): the line on the index says
  they follow D269's rule and how the tool is read, the fence says how
  the server's word is read on agy, and one line is added on the class of a failed agy call; no other constraint changed.
- **2026-12-24** — a call's own record names its session where nothing exact does (D1810 to D1815, amending D1240 and
  D1350, ending D598's deferral, the owner's ruling of 2026-12-24): the constraint on who makes a treecontext call says
  so; no other constraint changed. What the ruling left to the build stands apart as inferred (D1822).
- **2026-12-25** — what the tools say of themselves (D1869 to D1872, inferred, from the audit of beta.6): the tool
  surface says what a delete leaves (the record of the call, the entries still retired), and the fence says that a
  refusal is closed; no other constraint changed.
- **2026-12-24** — a turn an interrupt ends on Claude Code (D1816, the owner's ruling of the day; D1817 to D1821 for
  what the ruling left to the build): one paragraph beside the PostCompact event's; no other constraint changed.
- **2026-12-24** — what each row's words are searched at, and what the byte budget archives first (D1823 to D1826, the
  owner's rulings of 2026-12-02, closing two of D1668's items; D1827 to D1829 for what the rulings left to the build):
  the envelope constraint in the journal's capture section says so, and two lines are added, on the index columns and on
  the three classes; no other constraint changed.
- **2026-12-24** — a session's packet keeps its own chapter when another session retired it (D1830, the owner's ruling of 2026-12-02; D1831 to D1833 for what the ruling left to the coordinator's note and to the build): the re-orientation constraint says so; no other constraint changed.
- **2026-12-25** — a subagent's lane gives its report once (D1835, the owner's ruling of 2026-12-02; D1836 and
  D1837 for what the ruling left to the build): the summary-and-trail constraint in the orchestration section says so; no other constraint changed.
- **2026-12-25** — what an audit found install, uninstall and doctor to do or say wrongly, all of it older than beta.6
  (D1852 to D1859, all inferred): the constraint on the developer's own configuration files says what each now does; no
  other constraint changed.
- **2026-12-25** — a name or an id a handoff file, a merge or a caller sets adds no line to the packet (D1860, a defect the audit of 2026-12-24 found, in every release since 0.1.0-beta.1; D1861, the same through an entry's text; D1862, the packet's cut keeps the line that a record authorises nothing; D1863, a date no calendar holds costs only the date): the handoff constraint and the re-orientation constraint say so; no other constraint changed.
- **2026-12-25** — an entry with an impossible date stops no search, export, status or merge (D1887, found by the review of D1863, in every release since 0.1.0-beta.3; D1888, such a moment is said to be unknown; D1889, it is not the newest in a search's ranking or in the retention sweep): the handoff constraint says so; no other constraint changed.
- **2026-12-25** — install and uninstall never touch a hook that is not treecontext's (D1877, the owner's ruling of the day;
  D1878 for the files only earlier builds wrote into, D1879 for a reinstall): one clause in the same constraint; no other constraint changed.
- **2026-12-26** — an install over one that kept no record of its files keeps a copy of each file it replaces (D1890, the
  owner's ruling of the day; D1891, a dry run says so; D1892, no copy, no replacement): one clause in the same constraint; no other constraint changed.
- **2026-12-26** — another tool's hook that changes what treecontext's tools answer is told (D1895, the owner's ruling of the day; D1896 for what counts,
  D1897 for the line): one clause in the same constraint; no other constraint changed.
- **2026-12-26** — every search's page is decided in one place (D1915, the owner's ruling of the day, "one ranking function that every search goes through, with one table of the served numbers"; D1916 to D1919, inferred, for what the build read into it: a report's own weight read from the row, the one assembly of what is eligible, the stages' order, and which caller gets which table): one line in the ruled structure; no page and no constraint changed.
- **2026-12-26** — a ranking change is judged on kept copies of real journals (D1920, the owner's ruling of the day, which withdraws the mark of two prompts; D1921 to D1924, inferred, for the copies, the sets, the outcomes and the synthetic arm): one line in the ruled structure; no behaviour of the product and no constraint changed.
- **2026-12-26** — a search's reply names where else to look and counts nothing (D1925, the owner's ruling of the day, "the reply names, never counts"; D1926 to D1929, inferred, for which words count, what is rare, a worker's trail and who is given the names): one line in the ruled structure, and the constraint that readers start from summaries says so; no other constraint changed.
- **2026-12-25** — a compaction and the session it is of (D1881 to D1884, inferred, from the design note of the day on
  a subagent's compaction and its attack): the constraint on recovering self says that a subagent's compaction is not
  the session's start and that a compaction moves a session only where its transcript's folder says the client moved it; the lane-search constraint
  says that a subagent's compaction leaves no recovery snapshot; the fence on the compaction lifecycle says whose
  compaction leaves one; no other constraint changed.
- **2026-12-25** — the status reply is lighter and says what it listed, and the packet's line on the plan is shorter (D1844 to D1847, the owner's rulings of 2026-12-02; D1848 to D1850 for what the rulings left to the merge gates and the build): the two-kinds-of-checkpoint constraint, the main-checkout-as-a-lane and the record-authorises-nothing paragraphs and the three-outcomes constraint say so; no other constraint changed.
- **2026-12-27** — what `0.1` promises is the owner's statement of the day (D1930, `docs/what-0.1-promises.md`): seven promises as the bare minimum, nine further surfaces promised beside them, Codex CLI and Antigravity CLI as the main client best effort; "Reading order" points there, and the charter of 2026-08-12 stays as history. No constraint changed.
- **2026-12-27** — going back to an older release is always possible to the moment of the upgrade, by the copy, and no further (D1931, the owner's, amending D575): the fence entry on going back in place says so for every release and when it reopens; the README's "Going back" moves whole folders. No constraint changed.
- **2026-12-28** — five statements corrected to what is built, from an audit of the documents at the release of beta.6: the access log is ruled in and not built, deferred by the fence (D125, D128, D203, D267), and a search's reply names a helper's or a worker's trail and never counts it (D1925, D1928), said in three places. No constraint changed.
