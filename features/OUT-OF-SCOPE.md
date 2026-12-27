# The scope fence

Declined scope is as load-bearing as accepted scope: every entry here was
raised, considered, and ruled out, with the why in the owner's terms and
the ruling it came from. An agent that finds itself building a fence
entry is off the charter; re-opening one is an owner decision, made as a
new dated docket entry, never an implementation decision made in code.
Open questions are not fence material; they live in the journal until
ruled.

Each entry ends with one trailing parenthetical: the docket id or ids it
came from (`features/DOCKET.md`) and the ISO date of the ruling. A
Deferred or Named-assumption entry carries its reopening condition. The
fence was rewritten into this grammar at the docket backport of
2026-09-28 from the two fences it consolidates, the charter fence (rulings
of 2026-07-16 to 2026-08-01) and the migration-backup fence (the interview
of 2026-08-06 and its amendments through 2026-08-15); nothing was
re-decided, and the previous text is in git history.

## Declined

- **ORT on-disk model format** — no benefit at this model scale; the int8
  quantization variant is the win. Resights when the embedder tier's bench
  gate reopens on a model of materially different scale. (D1, 2026-07-12)
- **Trees in the journal** (RAPTOR, MemTree, BIRCH-PCA) — built,
  benchmarked, removed: no benefit for single-author chat-session recall
  over a flat store. Reopens when a new approach shows measured recall
  benefit on this workload. (D11 amended by D136, 2026-09-28)
- **Dual-tree + promotion pipeline** — same fate; complexity without
  measured recall benefit. Reopens when a new approach shows measured
  recall benefit on this workload. (D12 amended by D137, 2026-09-28)
- **Complex query fusion** across journal and code results — they stay
  simple, separately presented surfaces. Reopens when a new approach
  shows measured recall benefit on this workload. (D13 amended by D138,
  2026-09-28)
- **Server-side LLM / summarization** — the calling agent's job; the
  lexical backend registers no checkpoint or summarize machinery and its
  instructions must not mention any. Revised 2026-10-08: D215 amends
  D14 — the backend registers no tree-era checkpoint or summarize
  machinery and its instructions name none of it; the checkpoint of
  D158, a bookmark or a chapter summary, is an entry the agent itself
  writes, not machinery, and the instructions teach it, as the
  sanctioned change below records. (D14, 2026-07-16)
- **A dual database driver** — better-sqlite3 kept beside `node:sqlite`
  as a fallback for Nodes below the floor. One driver, zero native
  dependencies: a fallback keeps the ABI-mismatch failure class, the
  per-major prebuild chase and a second test surface for the one thing
  the switch removes. Reopens only if a supported platform ships a Node
  without `node:sqlite`. (D278, 2026-10-11)
- **A Node 22 floor for `node:sqlite`** — the 22 line's module warns on
  every load, a stderr line per hook process and per server start that
  the reference client's debug log records as an error; its API floor is
  22.16; and a text read truncated at an embedded NUL there, fixed in
  24.16 and never on 22. Suppressing the warning in the launcher would
  hide the line and keep the defect. The floor is `>=24.16` and moves
  only forward. (D278, 2026-10-11)
- **Pure-dense retrieval** — no seat at any tier; the ladder is BM25,
  BM25 plus static, BM25 plus int8 ONNX, every tier BM25-anchored. Dense
  search of any kind is not planned: it never worked in testing, and
  whether a new idea could make it work is an open research question
  (D1230, 2026-11-27); it reopens only if a new idea is proposed.
  (D18, 2026-07-23; the line then read "dense enters (if ever) as a
  fused, opt-in second ranked list")
- **Reference-frequency in default ranking** — never; it feeds session
  eviction ordering only, because hit-boosted ranking is the
  rich-get-richer loop that breaks reproducible search. (D21, 2026-07-23)
- **Per-entry / fragment eviction** — eviction is whole-session only;
  rounds are the conversation-window fabric. Copy-forward promotion of
  hot entries is the designated post-MVP shape if eviction reordering
  proves too weak. (D23, 2026-07-23)
- **Power-loss tail durability** (`synchronous=FULL`) — consistency across
  power loss is promised (the store opens clean); the last committed
  moments may be honestly lost. Never traded for write latency the
  charter does not need. (D24, 2026-07-23)
- **Multi-reference entries, media dedup, media versioning machinery** —
  exactly one reference per entry and several attachments are several
  entries; each attachment is a fact about the conversation and no bytes
  are stored, so duplicates cost nothing; a new version seen is a new
  event and drift detection is the hash-in-metadata convention, not a
  store mechanism. (D27, 2026-07-23)
- **Thumbnailing, transcoding, byte storage of media** — never: the
  journal is a text store and the description is the searchable surface.
  (D28, 2026-07-23)
- **Advertising unverified platform adapters** — Claude Code is the
  verified reference platform; a client's capture is advertised only
  once the hooks install writes for it have earned a live-payload
  verification pass, and bringing those hooks onto the charter's capture
  semantics is part of that pass; reaffirmed at the re-scope (D109).
  Codex CLI from 0.167.0 and Antigravity CLI from 1.5.3 earned theirs on
  2026-11-09 (D406, D408, D413, D415), each through hooks install writes
  that run the reference platform's hook scripts. No unwired adapter is
  kept in the build as scaffolding: the gemini adapter left it when D399
  retired Gemini CLI, and the codex, cursor, opencode and vscode adapters
  left it with the experimental flag, the one door to them, since a
  fence may decline a promise, never a writer (D406). (D30, 2026-07-23;
  amended per D406, 2026-11-09)
- **The tree-sitter code index** (`treecontext_code`, the grammars, the
  code backend and hints) — deprecated in full; owner's why: too low level
  for the lane this process operates at, and with million-token contexts
  an AST tool saves a few tokens, not enough to matter. Recovery, if ever
  wanted, is git. Resights when prevailing agent context windows fall
  materially below that premise. (D32, 2026-07-24)
- **Designing treecontext around unbuilt addons** — it stands on its own
  behind a published consumer contract (stable node ids, portable
  exports, open metadata, disclosed eviction); an addon's requirements
  enter through that addon's own scoping as new rulings, never inferred
  ahead of it. That contract is also the whole provision for a future
  code-tree consumer. (D33, D111 reaffirms, 2026-08-28)
- **Compaction lifecycle (Layer 3)** — out of the MVP charter: ccr owns
  the compaction interaction; the pre-compact snapshot and session-start
  rehydration hooks stay as working mechanics, unspecced by this suite.
  Resights when Claude Code ships a clear-session hook. Revised
  2026-10-08: the condition was already met when this resight clause
  was recorded — Claude Code's SessionStart fires with source `clear`,
  and the session-start hook has handled that source since 2026-07-27,
  commit 67b5793 — so the clause was stale at birth; the /clear path is
  now built and specced: the re-orientation packet on the clear chain,
  D216, and the `exec` hook command that lets the hook find its
  predecessor, D251. (D35, 2026-07-24)
  Amended 2026-10-30 (D286): "working mechanics, unspecced" covered a
  path that wrote a row into the store on every compaction, and that row
  compounded until a query reply ended the connection. What the drain
  WRITES from a snapshot (the recovery snapshot row: what it quotes, how
  much, and its boundaries) is in the charter now, journal-capture and
  journal-recall. Only the compaction interaction itself, when and why a
  compaction happens, stays with ccr. A fence may decline a promise,
  never a writer: anything that writes to the store is in the charter or
  out of the build. Amended 2026-10-31 (D290, D304): install writes
  Claude Code's idle-compaction key off when absent and the client is
  known to honor it, says so, never touches a user-set key; doctor
  reports it; the compaction interaction itself stays with ccr, the one
  declined promise this entry still fences. Amended 2026-11-02 (D375):
  the session-start claim is in the charter, a fresh session claiming a
  recovery snapshot only from its own lane and the recovery row written
  in the claiming session; the pre-compact snapshot and the compaction
  interaction stay with ccr. Amended 2026-12-25 (D1883): whose compaction
  leaves a snapshot is in the charter: the session's own, never one of its
  subagents'.
- **`treecontext_feedback`** — dropped from the tool surface: on the
  lexical backend it was an honest no-op that still promised an effect,
  wiring it into ranking is the loop the reference-frequency entry
  forbids, and every registered tool is context tax.  (D37, 2026-07-25)
- **Shared-process serving (the daemon)** — went with the tree era as a
  coupled dependency; `serve` runs standalone per session, and the
  multi-agent story is namespaces of one store with a single
  capture-drain owner. If a shared process is ever needed again, it
  returns through a new ruling. (D38, 2026-07-25)
- **Score fusion for the recency channel** (decay multipliers, normalized
  score fusion) — measured worse: a decay slope rides on corpus-dependent
  BM25 score ratios (the probe's strongest lexical hit fell to forty-fourth),
  where rank fusion pays one uniform price and needs no normalization.
  (D41, 2026-07-26)
- **Renaming the product** — the name stays: the tree is the working
  tree, git's own term, one journal per working tree. Resights when the
  npm name is no longer available or a trademark claim surfaces.
  Revised 2026-10-08: the npm package name became `treecontext-mcp`,
  D247 and D248; the product name, the `treecontext` command and the
  store directory stay, so this is a package-name change, not a rename
  of the product. (D42, 2026-07-26)
- **Rank-order claiming for contested window neighbors** — a contested
  neighbor goes to whichever hit comes first in the returned ordering,
  not to the higher-ranked hit regardless of sort. Reversible; the detail
  record lives in `flat-store-conversation-window.feature`. (D52,
  2026-07-31)
- **Automatic or age-based backup cleanup** — never; sweeping is manual
  and opt-in, and nothing deletes a backup without a user running the
  command. (D62, 2026-08-06)
- **Sweep alternatives, declined together** — verify-on-demand or
  grandfathering for unverdicted backups (no verdict means refused,
  labeled); extra ceremony for large sweeps (one `--yes` covers thirty-nine
  items as readily as two, because safety lives in per-item
  verification); all-or-nothing and prompt-per-refusal partial modes
  (chose delete-eligible, report-refused, with a partial-completion exit);
  always-keep-newest generation rules (each generation is verified
  independently); deleting corrupt backups as junk (unreadable means
  unverifiable); listing foreign `.bak` files as unrecognized (only the
  exact `treecontext.db.pre-migration-v<N>.bak` name is ours); `stores rm`
  taking no backups or all of them (verified go with the store, the rest
  are spared and named); interactive per-item confirmation (the house
  two-run dry-run then `--yes` idiom). (D63, 2026-08-06)
- **The HTTP transport** — tombstoned at the pre-release audit: both of
  its original consumers are gone and it is an unused network surface.
  (D77, 2026-08-12)
- **User backup verdicts** — user backups (`backup <dst>`) get no verdict,
  ever: verdicts belong to migration backups, whose twin state at the
  moment of recording is what makes them checkable; a user copy's
  validity is the SQLite online backup interface's guarantee, not a
  recorded claim. Resights when user backups stop resting on that
  guarantee. (D87, 2026-08-15)
- **Mobile operating systems in the support matrix** — mobile is a
  performance-envelope claim only; ARM is proven incidentally through the
  Apple-silicon lane. (D107, 2026-08-28)
- **Unicode / CJK tokenization category** — declined with provenance at
  the re-scope checklist sweep. (D117, 2026-08-28)
- **Per-subagent MCP servers** — too ambitious for the attribution
  program; a subagent talks only to the server its parent session talks
  to. (D124, 2026-09-23)
- **The compliance category** — no regulation, standard, hackathon rule
  or house rule binds treecontext in the hackathon scope. (D182,
  2026-10-07)

- **The performance category, for the subagent work** — declined with
  provenance at the beta.3 checklist sweep: no ruling of this program
  names a slowest acceptable lookup, first moment or export at the
  largest realistic run; security was confirmed as already answered by
  the traceability principle and not re-probed. (D306, 2026-10-31)
- **Gemini CLI as an agent entry** — archived 2026-11-09, as the
  Antigravity IDE was: Google deprecated Gemini CLI for Antigravity CLI,
  so install never detects or wires it, doctor gives it no client row,
  and its hook adapter and translated copy of the hooks are gone from the
  build. What stays is cleanup: uninstall's archived sweep takes back the
  entry, the copied hooks and the wrappers an earlier install wrote, and
  doctor names them while they are there; `~/.gemini/GEMINI.md` is
  Antigravity CLI's. Reopens if Google revives Gemini CLI. (D399,
  2026-11-09)

- **A prompt asking the dispatching agent to name its workflow
  subagents** — treecontext adds no line at a session's start or at a
  workflow's launch asking the main agent to name, label or type its
  workflow subagents: it would be paid in every session, most of which
  launch no workflow, a script's label reaches no hook event, and nothing
  could enforce it. How to brief a workflow's subagents is said in the
  README's workflows section and in the refusal of a brief for the
  catch-all role. (D501, 2026-11-16)
- **Going back to `0.1.0-beta.4` in place** — a store `0.1.0-beta.5` has
  opened is not taken back to the older release where it lies: the way
  back is the backup taken at the upgrade, the upgrade notes say so, and
  rows written since are lost unless exported first. A release already
  published cannot be made to behave differently toward a newer store.
  (D575, 2026-11-18)
  Amended 2026-12-27 (D1931, the owner's): this holds for every release,
  not for that pair. Going back is always possible to the moment of the
  upgrade, by the copy the upgrade took, and no further; what was written
  since is carried back by hand, by an export and an import or by an agent
  reading the newer store with SQL, and is not guaranteed. Reopens when a
  release is cut that an earlier, published one must be able to return
  from: that earlier release then needs its refusal's words and a restore
  command before it ships.
- **A workflow's run handed to a teammate on an older release** — the
  README says that reading a workflow's run needs `0.1.0-beta.5`; what an
  older release makes of such a file is not specified. (D576, 2026-11-18)
- **Deleting one workflow run's record whole** — the journal keeps
  history, and nobody has asked for it. (D580, 2026-11-18)
- **Token or cost totals for a subagent or a run** — another product
  than a journal. (D581, 2026-11-18)
- **Contract rows at sizes no recording holds** — outline rows at
  extreme sizes (64, 500 or 1000 subagents, 64 calls each, store-sized
  counts such as thousands of runs or lanes) are not charter tests: small
  sizes are bound from real recordings, and scale beyond them is best
  effort, attended to in the design so that it does not simply break.
  Reopens when someone runs at such a size and reports an issue, which
  is then tested and fixed. (D665, 2026-11-19)
- **A lane count of three hundred and forty-nine, five of them without a
  reply** — the row of that size is dropped from the scenarios that say a
  summary is filled in from the reply it ties to; the smaller rows went
  later with the pass itself (the entry below). Reopens when someone runs
  at such a size and reports an issue. (D1303, D665, 2026-11-28)
- **An upgrade pass that gives an old subagent's lane its captured reply
  as its summary** — struck with its scenarios: beta.4 kept a structured
  reply only as text flattened into its captured tool call, which stays in
  the subagent's lane and is found by search there; old lanes with no
  summary stay without one, counted and listed as any such lane. Reopens
  when a user asks for old replies to be marked. (D1460, D558, 2026-11-28)
- **Five scenarios of the reading feature at extreme sizes** — the line
  beside a result held under three thousand characters for a run of a
  thousand subagents, the packet counting subagents not yet ended past its
  limit, the packet giving way to counts at four hundred subagents not yet
  ended, a read of a run too large to list, and breadcrumbs counting lanes
  too many to name; each is dropped with its smaller row or its unit test
  staying. Reopens when someone runs at such a size and reports an issue.
  (D1330, D665, 2026-11-28)
- **A briefed workflow subagent that wrote nothing sent back for its
  checkpoint** — a workflow subagent under a brief whose key is only
  inferred, and that stops having written nothing under any key of its
  run, stops unasked, as D326 has a leg of an inferred key, and the run's
  facts count it as keyless; one that wrote under its key, so that the
  key is its own, is sent back once for its checkpoint. Sending back the
  first would cost a turn for every briefed subagent that writes nothing,
  every time a brief for its type is in effect. D549's scenario of 64
  reviewers sent back once each is struck, an extreme size. The question
  D810 left open until after `0.1.0-beta.5` is closed. Reopens when a
  user reports briefed subagents that leave no checkpoint. (D810,
  2026-11-21; D1333, D1491, D1493, 2026-11-28)
- **Dense search, of any kind** — not planned: it never worked in testing,
  and whether a new idea could make it work is an open research question;
  its two scenarios left the feature file and the wip register. Reopens
  only if a new idea is proposed. (D1230, 2026-11-27)
- **A run whose session vanished unregistered, settled as "never
  identified"** — declined for beta.5 by the owner's narrowing: a
  workflow's run opened in a session the journal never registered reads
  "not yet known" unless that session's end reaches the journal or this
  store's own records later name the opener or closer; a session no hook
  of its own registered has no client process on record, so it is never
  noticed gone. The scenario row "is noticed gone" is struck. The stdio
  server noticing at its exit that its own client has gone, and settling
  only the runs it can prove were its own, was open for beta.6 as an
  improvement, not owed, and is not built there. Reopens when a design
  of that notice is attacked
  and holds, or when a user reports such a run. (D1581, D1580, D1305,
  2026-11-29) Not built in beta.6: a settle made at exit before the
  journal had caught up would say "never identified" of a session about
  to be identified. The work on Windows session identity (D1810) does
  not bring it back. The server now learns which sessions its calls came
  from, and three things still stand in the way: it learns nothing of a
  session that made no treecontext call, or of a /clear after the last
  one; a closed stdin does not show that the client is gone, and on
  Windows the server has no client process to check; and Claude Code ends
  the server's processes there soon after it closes stdin, too soon to
  count on the journal catching up first. (D1798, D1815, D1581,
  2026-12-24)

## Deferred

- **Code-static embeddings** — behind a bench gate: extend the recall
  bench with a code-static variant and measure whether code-dense adds
  recall the BM25 plus English-static hybrid misses; check
  tokenization-shaped failures first. If it earns a seat: n-way RRF,
  never concatenation, never content-type routing. Reopens when
  code-static embeddings are proposed for the journal with that
  measurement in hand (dense search itself is not planned, D1230).
  (D19, 2026-07-23)
- **Embedder as a service** (sidecar, container) — post-MVP; a transport
  for the embedder tier, not a retrieval tier, and its reserved shapes
  (loud degrade on an unreachable embedder, local and remote ranking
  parity) would land only with dense search, which is not planned
  (D1230, 2026-11-27). Reopens only if a new idea for dense search is
  proposed. (D20, 2026-07-23)
- **Dense search** — not planned. It never worked in testing; whether
  any new idea could make it work is an open research question. Its two
  scenarios left the feature file and the wip register. Reopens only if
  a new idea is proposed. (D1230, 2026-11-27; D73, 2026-08-11, had
  excluded both scenarios from the first release as post-release work)
- **A visualizer, GUI, or on-the-fly approximate-neighbor index** — a
  future consumer, zero work in the first release; the index sits inside
  the optional-dense provision. Reopens when such a consumer is proposed.
  (D112, 2026-08-28)
- **The remainder of the attribution program** — the registry table,
  the access log, groups configuration, forgery refusal, log retention,
  the schema document and the delete and clear tiers follow the public
  release on the orchestration platform developer's timeline; the proposal's remaining
  sections seed that interview. Reopens when the orchestration platform
  developer's interview resumes after `0.1.0-beta.1`. Revised
  2026-10-08: the registry table shipped in `0.1.0-beta.1` as
  `session_registry`, migration 027, D235; the rest of this remainder —
  the access log, groups configuration, forgery refusal, log retention,
  the schema document and the delete and clear tiers — stays deferred.
  (D203, D191, D122 amended by D191, 2026-10-07)
- **The two-axis coverage bar and the latency gate** — the merged
  three-lane coverage harness ships report-only and the bar of complete
  coverage plus every non-equivalent mutant killed moves to the `0.1.x`
  line; the latency harness reports and never gates. Reopens when the
  `0.1.x` line opens the exclusion rulings. (D204, D194, D106 amended by D194,
  2026-10-07)
- **Group orientation** — a member orienting on self and on its group
  waits for groups configuration, which lands with the remainder of the
  attribution program; D168 stays in effect and unbuilt. Reopens when
  groups configuration lands. (D209, D168, 2026-10-08)
- **The beta.2 set** — references and the reverse index, self
  registration and writer stamps, file-bound export and import with the
  summary-only default and the self-describing file, and doctor's rows
  per client stay in effect and unbuilt between `0.1.0-beta.1` and
  `0.1.0-beta.2`, disclosed as such. Reopens, that is, builds, by
  `2026-10-16`. Revised 2026-10-08: the set was built on 2026-10-08
  and ships in `0.1.0-beta.1`; nothing of it stands in effect and
  unbuilt, D253, awaiting the owner's ratification. (D205, D197,
  2026-10-07)
- **The shape of N19 (every touch of an entry recorded) and N22 (a group
  of subagents found as a group)** — unscoped by the audit of
  2026-10-08; N19 is the access-log design shelved as the drain product,
  N22 a new feature, each two to four chunks if kept and a fence line if
  declined. Nothing is built toward either. Reopens at a scope session
  before `0.1.0-beta.3`, which rules each onto this fence or the
  schedule, ruling explicitly on the access log (D125, D128) and on
  group orientation (D168), which stays under its own entry above until
  then; D209's condition governs D168 until that session. (D267,
  2026-10-10)
- **Nothing a worker started outlives a cut** — declined for now: the
  promise that holds is D393's, the worker's process group ended on Linux
  and macOS at a cut by the door or any exit by signal; a CLI may run its
  tool commands outside that group (`setsid`, a detached spawn), and on
  Windows only the direct child is ended. Reopens when a live probe per
  CLI (Claude Code, Codex CLI, Antigravity CLI), on Linux and on macOS,
  has a worker start a long-running command through its own tool, cuts
  the worker, and reads whether the command is gone. (D394, 2026-11-09)
- **An Antigravity CLI main's identity, and its subagents as linked
  helpers** — deferred to `0.1.0-beta.5` or a user's request, whichever
  comes first. In `0.1.0-beta.4` an agy session the ticket door did not
  start is captured through the named hook and kept in its own session,
  writer unknown, in no checkout's lane; it registers no self, and a
  subagent's conversation is kept the same way, never linked to its
  parent. Reopens with: a recording of agy's MCP server process (its
  environment, whether one server serves several conversations), the
  session beacon under `exec` with a subagent running, and both orders
  of a child's start against its parent's call result. An agy worker
  started through `treecontext run` is not deferred. Deferred again at the beta.5 interview: it now reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it, and no longer at `0.1.0-beta.5`. (D422, D421, D596, D618,
  2026-11-18)
- **A census of an Antigravity CLI session** — deferred to
  `0.1.0-beta.5`: the dogfood census counts a Claude Code session's and a
  Codex CLI session's tool calls against the store, and not yet an agy
  session's, whose transcript carries no call id and would be counted by
  conversation and step. Until then an agy session's captured calls are
  counted by hand against its lane at the release gate, as they were for
  `0.1.0-beta.4` on two machines. Everything else D417 says of agy's
  event list and its recordings stands. Deferred again at the beta.5 interview: it now reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it, and no longer at `0.1.0-beta.5`. (D425, D417, D596, D618,
  2026-11-18)
- **A bookmark ask and a send-back from Codex CLI's stop hook** —
  declined until `0.1.0-beta.5`: at a Codex turn's end treecontext's
  hooks print nothing, so a Codex session is never asked for a bookmark
  and a Codex worker is never sent back by its stop hook, the ticket
  door's send-back being its one. Recorded live on 2026-11-09, Codex CLI
  0.167.0: Codex honours a Stop hook's block, and `codex exec` prints
  only its last reply, so the turn a block causes replaces a headless
  run's real answer, while a hook cannot yet tell `codex exec` from
  Codex's interactive interface. The bookmark interval stays Claude
  Code's. Reopens in `0.1.0-beta.5`, or when a hook can tell a headless
  Codex run from an interactive one. Deferred again at the beta.5 interview: it now reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it, and no longer at `0.1.0-beta.5`. (D410, D596, D618, 2026-11-18)

- **The developer's own close of a workflow's run** — a close of a
  workflow's run by hand, by an agent, a harness or the developer, is
  refused (D542, D543); the developer's own close from the command line
  is deferred, since it would add a closer to the set the record closes
  and a rule for settling the subagents not yet ended. Reopens if the
  probe shows that a workflow stopped in the client delivers no result
  a hook sees, or if a workflow's run is found stuck open in real use,
  its session alive and its result never arriving. The first of the two
  was met on 2026-11-18: a stopped workflow delivers no result, and the
  visionary kept the deferral, a run the client no longer lists reading
  as stopped before finishing without anyone closing it (D610 as amended
  by D615). (D544, 2026-11-17)
- **A bound on how long the journal may take** — `0.1.0-beta.5` sets no
  number at any size of run; ways of making it faster, such as holding
  rows in memory before they are stored, are explored when a problem is
  met. Reopens when a wait on the journal is met in use that the
  developer calls a problem: at a session's start, on a search reply, on
  the line beside a workflow's result, or at the first open after an
  upgrade. (D566, 2026-11-18)
- **The conversation compacted while a workflow runs** — probed, from
  Claude Code 2.1.332: the run's lanes and counts are as they were, the
  client's summarizer is marked as the client's own, and nothing more is
  promised. Reopens when a user reports a need for more. (D595, D650,
  2026-11-18; D1797, 2026-12-24)
- **Codex CLI and Antigravity CLI as the main client** — any work on
  either as the main client is deferred, in the visionary's words, and
  with it either as the main agent of a workflow or as its legs: legs
  on either, their send-backs, a clear or a resume, a session-start
  packet and orientation cost for an Antigravity main, and a call that
  client refuses. A worker of either client started through the ticket
  door is not main-client work and stays as built. For beta.6, what
  driven recordings find wanting on the core path of either as the main
  client (capture, session start, search, checkpoints) is reopened;
  workflows, legs and a bookmark ask from Codex CLI's stop hook stay
  here until the owner decides whether Codex becomes a second supported
  main client. Reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it. (D596, D618, 2026-11-18; D1800,
  2026-12-24)
- **Further capture candidates** — further Claude Code events as things
  to capture, the client's own file of persisted output, and how an exit
  is classed in VS Code and in Cursor. Reopens when a user reports a
  need for one of them. (D597, 2026-11-18)

- **The docket lint's older findings** — the findings the docket lint
  reports in rulings, ledger rows and fence entries from before the
  beta.5 interview, there since the lint was upgraded (52 on the tree as
  last committed, measured 2026-11-18), are paid in a housekeeping pass
  of their own and not mixed into that interview's record; until then
  the strict lint does not exit clean, and the handoff says so with the
  count. Reopens when the scope of `0.1.0-beta.5` is signed. (D658,
  2026-11-18)
- **Both the original and its branch live after a /resume** — after
  `/resume` on the original of a `/branch`, with both sessions then live
  and typed in, what each later does with the work the branch holds is
  not promised; the resume itself leaves the branch's work where it went
  and tells the original so (D894). Reopens when a user reports work lost
  or counted twice in that state. (D896 amends D873, 2026-11-21)
- **A link found wrong, between a /clear and a /resume** — when the
  journal first links a session to the wrong original and then, within
  ten seconds, finds it is a /branch of another, the work it had moved
  goes back to the session that held it, as that session's line stands
  then. If in those ten seconds the session that held it was also
  /cleared and then resumed in another terminal, the work goes back to
  the resumed session rather than to the one its /clear continued in.
  Not promised; no real use is known to reach it. Reopens when a user
  reports work under the wrong session that way. (D1068, 2026-11-24)
- **The branch resumes a subagent again after the original took it
  back** — once the resumed original has taken a subagent back from its
  `/branch`, the original's lane holds what the branch wrote before the
  take-back and nothing after it. If the branch then resumes that
  subagent again, what it does from then on is the branch's own lane,
  best effort: each of the two lanes shows its own row count (D1165),
  but the branch's lane may also count the original's rows, and a note
  it writes may fold into the original's lane. No recording shows the client
  allowing it. Reopens when a user reports it. (D1141, 2026-11-26)
- **A subagent taken back from a branch of a branch** — when a subagent
  was moved from a `/branch` on to a branch of that branch, and the
  resumed original then takes it back, its lane is read without the rows
  the second branch wrote: they are not marked as the branch's, and the
  lane's newest summary is missed when it was written there. Nothing is
  lost: those rows stay in the journal and are found by the subagent's
  agent id and by search. No recording shows it. Reopens when a user
  reports it. (D1166, 2026-11-26)
- **A second /branch after a take-back** — once the resumed original
  has taken a subagent back from its first `/branch`, a second `/branch`
  of the original that carries the subagent on reads its lane without
  the rows the first branch wrote. They come back to the lane if the
  original takes the subagent back again, and they stay in the journal,
  found by its agent id and by search. No recording shows it. Reopens
  when a user reports it. (D1167, 2026-11-26)
- **A finished subagent messaged again in a /branch** — a subagent that
  had ended before a `/branch` and is messaged again in the branch is
  recorded as a second lane under the branch, not revived in its first
  lane. The list of lanes then shows two lanes for one subagent, each
  with its own row count. No recording shows the client allowing it.
  Reopens when one does. (D1168, 2026-11-26)
- **A finished subagent messaged again after a /clear** — a subagent the
  Agent tool started that had finished before a `/clear`, and is messaged
  again under the same id in the session the `/clear` continued, is
  recorded as a second lane under the continuing session, not revived in
  its first lane. The list of lanes then shows two lanes for one
  subagent, each with its own row count. Nothing is lost: both lanes'
  rows stay in the journal. No recording shows the client allowing it.
  Reopens when one does. (D987, D1222, 2026-11-27)
- **The journal has not caught up at a workflow's result, or at a session's
  exit right after it** — what was captured in the last seconds (a
  workflow subagent's last tool calls, the result's prompt, the last reply)
  waits in the store and becomes rows at the next drain of any capturing
  treecontext server open on that store (Claude Code's, or Codex CLI's or
  Antigravity CLI's with their hooks installed), which drains every
  session's events (a Claude Code session's server drains every 5
  seconds; a burst of many subagents takes longer), or, where none is
  open, when the next capturing one starts. The server's shutdown and the session-end hook drain nothing.
  Nothing is lost, it is late, and each row keeps the moment its event was
  captured: a reader who looks at once by export, search or plain SQL may
  not find the last tool calls, the result's prompt or the last reply.
  D513's promise that no captured event is left waiting after a headless
  session's exit is not built; the line beside the result counts the
  whole run at once, and a workflow subagent's summary is a row at its
  stop. Reopens when a user reports it. (D1182, 2026-11-26; D1490,
  2026-11-28)
- **A /clear read as a /branch when the old session's end comes last**
  — when a workflow's subagents keep working across a /clear, the
  journal links the new session to the old one. If a subagent's event
  and the new session's start both reach the journal before the old
  session's end does, or the start waits out a locked store and is
  written later, the new session may be shown as a /branch of the old
  one instead. Its first packet then cannot show the old session's
  chapter summary or bookmark, and later /clears do not reach back to
  them. The workflow run still finishes and counts its subagents. Not
  promised; no recording shows the client sending the end that late.
  Reopens when a user reports a /clear shown as a /branch. (D1158,
  2026-11-26)
- **A refused checkpoint with a /branch in the same instant** — when a
  workflow subagent's checkpoint is refused for its size, and the
  developer types /branch in the few milliseconds between the refusal
  and the client's report of it, the refusal is not matched to its
  writer: the journal does not record which subagent's call was refused,
  and the refusal does not settle that subagent's key. Not promised.
  Reopens when a user reports it. (D1069, 2026-11-24)
- **Two hardenings that rely on the order of events** — a run is not
  joined under its owner first when a stored fork link meets an origin's
  events that land late, and work moved through a branch of a branch is
  not noted at every hop. Both cases are covered by the order the journal
  keeps: a fork's start waits behind its origin's waiting events (D1040).
  Reopens when a user reports work joined to the wrong run or lost across
  a branch of a branch. (D1138, 2026-11-26)
- **Forks beyond the recordings** — two copies made of one session, a
  fork of a fork beyond what the fork rulings give, and forks of
  workflows larger than the recorded three subagents are best effort,
  read by the same rules with no scenario of their own. Reopens when a
  recording or a user's report shows one of them. (D874, 2026-11-21)
- **Forks on Codex CLI and Antigravity CLI** — forks are read for Claude
  Code only; no event of either client known today marks a session as a
  fork of another. Reopens when one is found to start a session as a
  fork and to say so to a hook. (D875, 2026-11-21)
- **A move to the background that the client does resume** — a client
  that resumes the carried workflow sends new starts under the fork after
  the run reads stopped with its session; best effort, no scenario. The
  recording shows the work not resumed. Reopens when a recording or a
  user's report shows a resumed one. (D899, 2026-11-21)
- **A fork's start held through an outage** — linked by the held start's
  replay as any held start is (D794), with no scenario of its own.
  Reopens when a recording or a user's report shows a fork's link lost
  that way. (D899, 2026-11-21)
- **A /clear in a copy re-oriented from the original's notes** — in
  beta.5 a copy's /clear re-orients from the copy's own notes, with a
  pointer to the original's chapter as of the fork (D892); reading the
  original's notes, turns and supersessions as they stood at the fork is
  left for a later release. Reopens when a user asks for it or the
  pointer is shown not to be enough. (D899, 2026-11-21)

## Named assumptions

- **Hand deletion is the path for refused backups** — orphans with failed
  or missing verdicts, corrupt backup files, and pre-verdict backups stay
  on disk until the user removes them by hand; an accepted consequence,
  not a gap. Narrowed 2026-08-10: verified orphans have the explicit
  `stores rm` path (D70). Reopens if a backup the sweep refuses ever needs
  an automatic path. (D68, 2026-08-06)
- **Deletion-failure worlds are staged by a filesystem fault seam** — a
  path-scoped rmSync seam, not file modes, because mode-based staging
  would unbind the scenarios on Windows and the sidecar-only failure
  cannot be staged on a real filesystem at all. Reopens when a portable
  filesystem-fault-injection primitive exists across POSIX and Windows.
  (D85, 2026-08-14)
- **The shell/stray precedence branch is unreachable for shells** — a
  listing row can never be both (a shell has no database, a stray has an
  openable empty one), so the branch stays as written and each label is
  pinned separately. Reopens if a row could ever be both. (D89,
  2026-08-15)

- **Treecontext stays a faithful journal of the session** — with
  sufficient metadata to understand who contributed and to recreate the
  timeline; the ground every beta.3 ruling rests on, restating the
  charter's own stance: capture judged by whether a future agent would
  find the moment, honest timestamps, attribution earned. Reopens if a
  ruling of this program would have the store synthesize, rewrite or
  drop a row's writer or moment, would let a checkpoint lookup return
  something the journal does not hold, or would let a leg's rows enter
  the store without the writer and moment the rest of the journal
  carries.
  (D283, 2026-10-29)
- **agy's transcript keeps the layout recorded at `1.5.3`** — agy's
  events carry no tool output and no reply, so capture reads both from
  `transcript_full.jsonl`, one JSON line per step, the step a PostToolUse
  names being the call's result: agy's file, not an interface it
  documents or promises to keep. Where the layout is not the recorded
  one, a call is kept with its name and arguments and says its output
  was not captured, never dropped (D415), and doctor names agy's version
  beside the one recorded. Reopens when agy documents a stable way to
  read a call's output or a reply, or puts them in its events.
  (D418, 2026-11-09)

- **Six things Claude Code does for a workflow and has not promised** —
  it sends the subagent start and stop events for a workflow's
  subagents, a default one reports the type "workflow-subagent", the
  launch's result carries the run's id, a relaunch keeps that id, the
  completion arrives as a prompt a hook sees, and the Agent tool's
  return names the subagent it started. None is documented; each is
  pinned by a scenario bound from a recorded payload, which shows what
  the journal does with that payload and cannot show that the client
  still sends it, so each is also watched in the field (D570 as amended
  by D585). Four were seen to hold on Claude Code `2.1.327`. Reopens
  when the field check reports that one no longer holds, when a payload
  recorded anew shows it, or when the client documents any of them
  differently. (D612 amends D569 amends D504, 2026-11-18)
- **Two signals that place a workflow's subagent in its run** — where
  two workflows of one session are open and the documented rule cannot
  decide, a subagent is placed by the transcript path Claude Code's stop
  event gives it, which holds the run's id, or by the client's run file,
  which names the run's subagents; neither is documented as an
  interface, and until one places it the subagent reads "run not yet
  known", never a guessed run (D669). Seen on Claude Code `2.1.328`,
  where no other field told two runs' subagents apart. Each is watched
  in the field. Reopens when the field check reports that either no
  longer places a workflow's subagent. (D670, 2026-11-19)
- **What ties a worker to the workflow subagent that started it** — no
  field Claude Code sends names a worker's starter: a `claude -p`
  worker's own session carries no agent id, parent or ticket, and no
  variable of a workflow subagent's shell names the subagent
  (`CLAUDE_CODE_SESSION_ID` there is the launching session's id, seen on
  `2.1.330`). The journal ties a worker to the Bash call that ran
  `treecontext run` by three things the client does and has not
  documented, none depended on alone: the client puts a command's error
  stream into the output it reports for the call, where the door's own
  line names the worker's session; the call's `tool_input.command` is the
  command as run, its ticket flags readable; `duration_ms` is how long the
  call ran. Where neither the door's line nor exactly one worker the
  command spells ties it, the worker is placed by its declared parent
  alone, marked declared, never guessed (D531). `CLAUDE_CODE_SESSION_ID`
  reaches the journal only as what a ticket declares. The first is
  watched in the field (`worker-door-line`). Reopens when the field
  check reports it, when a recording shows any of them changed, or when
  the client gives a subagent's shell its own agent id. A thing the
  client does and has not promised, held and watched as the six above are
  (D612 amends D569 amends D504), read as one hint among several under
  the owner's ruling on undocumented signals (D668), unit 18 of beta.5,
  2026-11-21.
- **The client's id for an MCP call, in the request** — every MCP
  `tools/call` Claude Code sends carries its own id for the call in the
  request's `_meta` under `claudecode/toolUseId`, the same id its hooks
  give that call as `tool_use_id`; undocumented. Seen equal in a live
  capture on `2.1.330` for a main agent's call and an Agent-tool
  subagent's. The journal reads it at the insert tool to match a
  folded call's echo to the fold it remembered (D802), and in every
  tool's handler to find the call's own record of who makes it (D1240)
  and, where nothing tells the server its session exactly, of which
  session made it (D1810), as a hint: used where present and shaped as a call id, and otherwise
  the match falls back to session and the nearest moment and the caller
  to the time rule (D240), which Codex CLI, Antigravity CLI and older
  clients always use. Watched in the field (`call-id`: a call that
  carries no id while the record its hook wrote is there). Reopens when
  a release stops sending it or sends an id its hooks do not give the
  call. A thing the client does and has not promised, held under the
  owner's ruling on undocumented signals (D668). (D837, 2026-11-21;
  D1243, 2026-11-28; D1810, 2026-12-24)
- **The order of a call and its PreToolUse hook, and who a hook names** —
  the call record (D1240) rests on two things Claude Code documents: a
  PreToolUse command hook runs to its end before the client goes on
  with the call, and a subagent's hook payload carries its `agent_id`
  while the main agent's carries none (a main thread started with
  `--agent` carries `agent_type` alone, and is the main agent). Where the
  first fails, a record lands after its call is answered and the search
  falls back to the time rule with the reason; where the second fails, a
  subagent reads as the main agent. Watched in the field (`call-record`:
  calls in a row that carry the client's id and find no record while the
  settings wire the hook; `call-echo`: the echo of an insert its call's
  record stamped, D1350, naming another agent, or another session
  (D1813), than the record had).
  Reopens when the field check reports either
  sign, or a recording shows a call answered before its hook ended.
  (D1242, 2026-11-28)
- **An agent that misses a search searches again** — an agent asked to
  recall something sends two or three searches at a time, breaking the
  request into terms or concepts; the visionary's observation and, in
  his word, an assumption, on which the ruling that the journal adds
  nothing for a search that misses everywhere rests (D554 as amended by
  D557). Not checked against the journal's own captured queries. Reopens
  if agents are seen to send one search for a request and stop at a
  miss, or a client's agent is found not to rephrase. (D555,
  2026-11-18)
- **A fork's link to where it came from** — a copy made by `/fork` or
  `--fork-session`, and a fork made by a move to the background, is
  linked to its original by its transcript: first the provenance row the
  client writes into it (`derived-from`, version 1, naming the original
  and the client's word `via`), only an entry whose `via` is `branch`,
  `fork` or `background` naming an origin (`subprocess`, a session
  started from another session's shell, and any other `via` naming
  none), then the rows it carried naming the original's session; a
  branch's sign is its end and its start sharing a prompt id, or its
  provenance row with `via` `branch`. Verified on Claude Code 2.1.330 by
  the round-six recordings' sidecars and a headless probe, no longer
  assumed: every hook is spawned through a shell, the client being the
  hook's grandparent; a branch's start finds its transcript already
  holding the original's rows and its provenance row, so a branch is
  linked at its start; a `/fork` copy's start finds two rows and none of
  the original's, its provenance row written before its first prompt, and
  a `--fork-session` copy's start finds no transcript yet, so a copy is
  linked at its first later event and told its line there (D905); a
  `/branch`'s original, its branch and a `/clear` in it run in one client
  process, a `/fork` copy attached from another terminal in another.
  Still assumed: the same process for a move to the background and a
  `claude agents` screen session in its own; when a `--fork-session`
  copy's provenance row is written relative to its first prompt. All are
  things Claude Code does and has not promised, each read as one hint
  among several under the owner's ruling on undocumented signals (D668),
  none described as documented. A copy whose transcript does not name its
  original reads as a fork whose origin is not known. Reopens when a
  recording shows any of them otherwise, or when the client documents
  another link. (D897 amends D876, D901 amends D897, D906 amends D901,
  2026-11-21)

## Out of reach by construction

- **A pid-keyed namespace rung on Windows** — the `.cmd` hook wrapper
  cannot exec into node, so the hook's parent pid is a per-process shell
  and the pid rung never fires there; Windows resolves by the
  session-keyed annotation the drain publishes from exact echo evidence.
  (D90, D95, 2026-08-20)
- **Charter detail (d)** — a lettering skip: the file map cites every
  other letter and no one can reconstruct a dropped one. If a real detail
  ever resurfaces it enters through a new ruling. (D34, 2026-07-24)
- **Clearing on the developer's behalf** — no hook or tool can issue a
  /clear; the prompt hook never sees the command (476 captured turns in
  the live store, none of them the command), so treecontext suggests a
  clear after a chapter summary and never performs one. (D173,
  2026-10-07)
- **The live model reply after a clear** — whether the agent shows the
  packet first is the model's act; the scenarios bind on the packet the
  hook emits and on the instructions that say to show it, and the
  dogfood sessions are the running evidence. (D188, 2026-10-07)
- **The other four stack tools** — gherkin-node-test, docketry,
  gherkin-trace and the scope and audit skills live in their own
  repositories; the hackathon vision names them as the environment this
  contract works inside, and nothing here binds them. (N23, D155,
  2026-10-05)

- **Not-started at the hooks door** — a Claude Code subagent cannot be
  declined at its start: the subagent-start hook is context-only by the
  platform's rules, so a hooks-door leg at an unreachable store starts
  cold and the dropped start is marked as a capture gap; not-started
  holds at the ticket door, where the door is the spawner. (D314,
  2026-10-31)
- **How the hooks door reads a brief it is not handed** — the
  subagent-start payload carries the subagent's id and role, not its
  prompt; the key is inferred from the role's newest brief, ambiguous
  when more than one is in effect, settled by the leg's first write. A
  hook on the Agent tool call that pairs the prompt with the spawn is
  left to the build, bound by that behavior. (D320, 2026-10-31)
- **Antigravity CLI's subagent legs, and what its hooks cannot see** —
  Antigravity CLI is an agent entry for the tools since D383, and from
  agy `1.5.3` a captured client: install writes its named hook beside the
  developer's (D413), its sessions' prompts, tool calls with the output
  agy's transcript holds by the end of each model call, and replies are
  journaled (D415), and a main registers a self at its session start
  without a subagent's start ever taking its identity over (D416); a
  subagent is registered as a helper of the session that started it,
  linked through the parent's `invoke_subagent` call, its role the
  writer and the message it sends its parent its summary (D418). Amended
  2026-11-09 by D413, D416 and D418: before them install wrote no agy
  hooks, nothing of an agy session was captured, a main agy session
  registered no self and a subagent had no registered role. What stays
  out: subagent legs through the hooks door and the pointer on a
  subagent's return, agy 1.5.3 having no SubagentStart, SubagentStop or
  return event and nothing in a subagent's events naming its parent, so
  no key, first moment or send-back can follow from one. An agy below `1.5.3` stays tools-only, its main
  registering no self and its headless workers journaled through their
  tools, the ticket door's rows and their summary. Reopens for legs at
  `beta.5`, or when agy gains a subagent event or a parent link in a
  subagent's events. Deferred again at the beta.5 interview: it now reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it, and no longer at `0.1.0-beta.5`. (D370 amended by D383 and by D418, D596, D618, 2026-11-18)
- **An interrupted Codex CLI turn's partial reply** — Codex fires
  `Interrupt` and no `Stop` for a turn the developer interrupts, and the
  turn's partial reply is in no payload (recorded live 2026-11-09, Codex
  CLI 0.167.0), so the journal says the turn was interrupted, with a
  capture-gap entry naming its reply as not captured, and writes no
  assistant text for it; Codex's transcript is not read for it, Codex
  calling its transcript no stable interface. Reopens if Codex's
  `Interrupt` carries the partial reply. (D408, 2026-11-09)
- **An interrupted Claude Code turn's partial reply, and what its event
  does not show** — Claude Code's `Interrupt` carries no reply; its
  transcript holds what was written so far, and the journal does not keep
  it: a half sentence indexed as the agent's prose needs its own ruling.
  The turn's line says it is missing. Also not covered, each said in the
  README: a Claude Code older than `2.1.335`, or one whose version install
  could not read; an interrupt the client sends no event for (while it is
  exiting, or by `Ctrl+Enter` with queued messages); the running call of a
  subagent stopped with the turn, alone or with its workflow; and a call
  the transcript does not show within the hook's wait, or not in the last
  4 MiB the hook reads, where the line says one may be missing. A batch of
  parallel calls cut by an interrupt, and a turn whose closing line names no
  message (the shape of a call declined at its prompt), are journaled by the
  rule read from single calls, checked once against the client's own
  transcripts: no recording in the repository holds one.
  Reopens for the partial reply when a user asks for it. (D1816 to D1821,
  2026-12-24)
- **A call agy refuses in a headless run, and the rest of its turn** —
  under any permission preset but `always-proceed`, or with none set
  (D414), agy `1.5.3` may deny a call no rule allows in a headless run;
  in the denial recorded, under agy's default, agy printed nothing,
  exited 0, and fired no PostToolUse, PostInvocation or Stop, so
  neither the refused call nor the end of its turn reaches a hook; the
  call exists only in agy's transcript, and a ticketed worker's summary
  row carries agy's own line from its error stream (D384). Recovering the
  call from the transcript at the conversation's next event, or by the
  ticket door at the worker's exit, was not taken for beta.4 (D418).
  A refusal in an interactive session, where the turn may go on, was not
  recorded, and is not promised either: whether its call reaches a hook
  or only the transcript is unknown. Reopens if agy fires an event for a
  refused call, when an interactive refusal is recorded, or when the
  owner asks for the transcript to be read for it. (D418, 2026-11-09)
- **A recovery note after an Antigravity CLI compaction** — agy `1.5.3`
  has no compaction event, so nothing marks a compaction of an agy
  session and no recovery snapshot follows one; agy's list names the
  absence (D417). Reopens if agy gains a compaction event. (D417,
  2026-11-09)
- **An outcome for an agy shell command** — agy sends a PostToolUse with
  an empty `error` for a command that exits non-zero; the exit code is
  only in the transcript's text, so the entry carries no outcome mark of
  the client's and its ending is read from its text (D415). Reopens if
  agy's event states a call's outcome. (D415, 2026-11-09)
- **Legs on Codex CLI** — a Codex subagent is registered, retired and
  kept as a summary since D411, and is never a leg: the message Codex's
  spawn tool carries is an opaque blob no hook can read, so no key can be
  inferred from its brief, and no first moment, send-back or pointer on
  the spawn's return follows from one. Reopens if Codex hands a hook the
  subagent's prompt, or with workflows in `0.1.0-beta.5`, where Claude
  Code's legs are ruled again. Deferred again at the beta.5 interview: it now reopens when the
  visionary's own use moves to a Codex CLI or an Antigravity CLI main
  agent, or a user asks for it, and no longer at `0.1.0-beta.5`. (D411, D596, D618, 2026-11-18)

## Roads not taken

- Declined alternative, Copy-forward references — a note that responds to an earlier entry
  carries no copy of it; it names the entry by id and says in its own
  words what it responds to, git-fashion, and the store resolves
  "referenced by" at read time. Copies are duplicates, and trails fork
  when a copy is itself referenced. (D186, 2026-10-07)
- Declined alternative, Cross-lane supersession that retires the target — a subagent's
  newer note on the orchestrator's chapter is a pointer the owning lane
  sees, never a flag flip on another lane's entry; only a lane's own
  writer retires that lane's pointers. (D169, 2026-10-07)
- Declined alternative, Capture promised on Codex CLI, Gemini CLI, Cursor or VS Code —
  the compatibility matrix documents each client's hook support with the
  date of the documentation checked; a row never claims a test it does
  not have, and capture is promised only where verified live: since D412
  exactly three rows, Claude Code; Codex CLI from 0.167.0 with its hooks
  trusted; Antigravity CLI from 1.5.3 with its named hook written, the
  last two each resting on recordings of their own. (D153 amended by
  D412, 2026-11-09)
- Declined alternative, Trusting Codex's hooks on the developer's behalf
  — install writing Codex's record of trusted hooks, or running Codex
  with the flag that bypasses hook trust, so capture starts with no step
  left: trust is the developer's answer to Codex, given in `/hooks`;
  install says the step is left and doctor says whether it is done.
  (D406, D407, 2026-11-09)
- Declined alternative, The main checkout's status unscoped, its own pointers labelled and
  other lanes' chapters listed beside them — the main checkout is a lane
  like any worktree: scoped to its own by default, aware of the others by
  count and name, widened on request. (D372, 2026-11-02)
- Declined alternative, Other lanes' chapter text in a fresh start's packet or status —
  awareness is a count, at most three lane names and where to look;
  content is fetched deliberately. (D373, 2026-11-02)
- Declined alternative, An orientation search left store-wide with a label on each other
  lane's hit, scoped by writer stamp, or promised to rank the lane's own
  chapter first — the search is scoped to the session's own lane, read
  from the registry; the chapter is found and never contradicted;
  `scope: "all"` widens. (D374, 2026-11-02)
- Declined alternative, Re-orienting from the project's newest chapter regardless of who
  wrote it — a fresh start anchors on self, recovered from where the
  session runs; a stranger's thread is the confusion self removes.
  (D167, 2026-10-07)
- Declined alternative, Work pausing while the memory is down — nothing treecontext does
  blocks a turn; capture degrades with a gap marker, re-orientation
  falls back to what it can reach, and doctor names the cause. (D175,
  2026-10-07)
- gzip as a second codec, or a compression-floor raise (D103, 2026-08-28)
- retiring the Cursor integration (D104, 2026-08-28)
- push or automatic flow-back between namespaces (D105, 2026-08-28)
- coverage-ratchet sequencing, or a coverage-only release blocker without
  the mutation axis (D106, 2026-08-28)
- a mobile smoke lane, or a fenced mobile option (D107, 2026-08-28)
- a raw p95 latency gate in continuous integration (D108, 2026-08-28)
- unverified hook wiring shipped as capture (D109, 2026-08-28)
- multi-human users of one store (D110, 2026-08-28)
- reserving code-tree seams ahead of a consumer (D111, 2026-08-28)
- a visualizer roadmap inside the release line (D112, 2026-08-28)
- the additive-automatic, destructive-opt-in migration split (D59,
  2026-08-05)
- the count-at-sweep-time content check (D60, 2026-08-06)
- failing the open when the completion comparison fails (D64,
  2026-08-06)
- the pass's accept-the-edge entry letting prune bypass the verdict rule
  (D65, 2026-08-06; permanent per D99, 2026-08-24)
- the sweep auto-reclaiming verified orphans, or doctor-advice-only (D70,
  2026-08-10)
- refusing every unaddressable store name, or keeping to cope downstream
  (D72, 2026-08-11)
- the lockfile model of multi-writer safety (D80, 2026-08-12)
- the pid-first rung order (D95, 2026-08-20)
- the same-namespace second-server refusal (D96, 2026-08-20)
- the attribution program after the tag, drafted into a staged directory
  the runner does not read; or needs and fence only until the tag (D122,
  2026-09-23)
- the repo's prose style with no lint over the record; the docket plus a
  deferred backfill (D123, reversed by D130, 2026-09-28)
- an agent definition declaring its own treecontext server (D124,
  2026-09-23)
- a namespace per subagent (D127, 2026-09-23)
- one combined table for the registry and the access log (D128,
  2026-09-23)
- removing namespaces, or extending them to carry subagent lanes (D129,
  2026-09-23)
- Developer outcome after /clear: the full checkpoint returned unasked;
  a short pointer then a choice; silent re-orientation — the visionary
  reframed to feedback on what re-oriented. (D145, 2026-10-05)
- No-checkpoint path: the agent writes the checkpoint itself; the newest
  entries silently are the checkpoint; re-orient and say so with no
  nudge. (D146, 2026-10-05)
- Orchestrator outcome: a true namespace per subagent rather than a
  separable trail by writer. (D148, D196, 2026-10-07)
- Subagent start: the whole project memory; only the orchestrator's
  brief; its own trail only, widening on request. (D150, 2026-10-05)
- Teammate handoff: summary only, never the trail; summary and trail
  always. (D151, 2026-10-05)
- Other agents: full capture claimed on Codex and VS Code outright;
  tool-only with no matrix. (D153, 2026-10-05)
- Installer: writing hooks for every documented client labeled
  documented-only; Claude Code only with hand-copy instructions. (D154,
  D161, 2026-10-06)
- Auto-checkpoint: manual only, taught by the nudge; neither, raw tail
  only; a fixed unconfigurable interval. (D156, 2026-10-05)
- Default interval: {10} rounds or {30} minutes; rounds only; off by
  default. (D157, 2026-10-05)
- Re-orientation shape: the newest checkpoint of either kind then the
  tail; the chapter plus the tail since the chapter with bookmarks only
  as search anchors. (D159, D187, 2026-10-07)
- Injected budget: a large automatic cap of about {500000} characters; a
  configurable budget with a small default and a large ceiling. (D162,
  2026-10-06)
- Interval extremes: zero refused as invalid with retries on failure;
  any value and any failure silent. (D163, 2026-10-06)
- Same-store import: refused with a message naming the merge tool; copies
  with new ids and back-pointers; summaries only. (D164, 2026-10-07)
- Import provenance: a warning when the file's claims disagree with its
  contents; trusting the file as the sender's. (D165, 2026-10-07)
- Bookmarks in status: all live with status filtering; absent from
  status entirely. (D166, 2026-10-07)
- Fresh start: the newest from a session in the same directory with no
  notion of self; nothing automatic on a fresh start. (D167, 2026-10-07)
- Main checkout fresh start: its own line only beside another lane; the
  other lanes' chapters in the packet. (D373, 2026-11-02)
- Lane derivation: a self stamped on captured rows at the drain; a stamp
  on first open rewriting stored rows. (D376, 2026-11-02)
- Orphaned pre-stamp chapters: doctor listing them for a human to
  retire; disclosure only; any writer retiring one; the door open where
  main has registered; bookmarks through the door; a packet line telling
  main its chapter was retired. (D378, 2026-11-02)
- Lane model: cross-lane supersession that retires the target; a
  top-down model where the main lane owns its derivatives. (D169,
  2026-10-07)
- Handoff cap: a soft cap everywhere with a warning; no cap anywhere.
  (D170, 2026-10-07)
- Security: no new behaviour beyond provenance; a store-file privacy
  rule; a subagent barred from whole-journal export. (D177, 2026-10-07)
- Ops burden as separate needs: a no-upgrade-mid-sprint rule; a
  retention-never-asks rule. (N26, D178, 2026-10-07)
- Diagnosability: per-turn capture inquiry; a re-orientation log; a
  per-file import listing. (D179, 2026-10-07)
- Evolvability: no promises at all, the store format included. (D180,
  2026-10-07)
- References: copy-forward; the whole chain returned on every hit.
  (D186, 2026-10-07)
- Binding the re-orientation Then: a recorded live transcript; the Then
  kept on the reply with the gap carried. (D188, 2026-10-07)
- Self for a worktree session: declared by the agent from an injected
  token; both with mismatch disclosure. (D190, 2026-10-07)
- The attribution program: kept whole with the date moving; retired
  with the slice as all that was needed. (D191, 2026-10-07)
- Version: `0.1.0-rc.8` under `next`; `0.1.0-alpha.1`; `0.1.0` final on
  the day. (D192, 2026-10-07)
- Coverage: a no-regression ratchet at the 2026-10-05 figures; D106 kept
  with the beta outside the gate. (D194, 2026-10-07)
- Release split: the visionary marking each item; no split with the date
  moving. (D197, 2026-10-07)
- The nudge cadence: once per session with restarts repeating; once per
  store ever; once per session until a chapter exists. (D198,
  2026-10-07)
- Handoff doors: the tool door only; commands only. (D199, 2026-10-07)
- The design document's home: the root as seed with a pointer beside the
  features; a full copy at both paths. (D200, 2026-10-07)

- Declined alternative, Dropping recovery snapshot rows from search —
  they are the only record of what a compaction found, and D3 keeps every
  capture; Storing the recovery row as an auto-capture tool event —
  changes its dedup class and session lane, more than a hotfix carries;
  and, Shrinking the existing rows' content — retention never destroys,
  and export still returns their words. (D286, 2026-10-30)
- Declined alternative, Shielding an oversized reply — off by default,
  and a 30 MB file pointer is still a 30 MB read; Failing the query
  outright — the agent loses the page for one oversized entry; and,
  Cutting exports — an export that lies about being whole is worse than
  one refused. (D287, 2026-10-30)
- Declined alternative, The main agent writes a cut leg's checkpoint from
  the trail — costs the orchestrator the context the legs exist to keep
  out of it; and, Nobody writes it, the trail is the checkpoint — every
  resumed leg pays the orientation cost on every resume. (D279,
  2026-10-29)
- Declined alternative, Newest checkpoint by time wins silently — a late
  original or an early review hands the next leg the wrong one with no
  sign; and, Only the work's own role may checkpoint — rules out the
  technical-writer, project-manager and reviewer roles the visionary
  named. (D280, 2026-10-29)
- Declined alternative, A per-role checkpointer setting in the project's
  configuration — goes stale when a pipeline changes shape between runs;
  and, The ask always fires and the worker answers with a pointer — a
  turn on every such leg, the ceremony ruled out. (D281, 2026-10-29)
- Declined alternative, One journal-subagents file holding everything —
  largest in the corpus, three actors' outcomes mixed; and, Extending
  journal-orchestration with no new file — triples in size. (D282,
  2026-10-29)
- Declined alternative, The brief names who consumes the summary; a
  harness-owned run the main agent hears only the end of; a leg started
  with no return at all — the one-line pointer comes back every time and
  costs one line. (D285, 2026-10-29)
- Declined alternative, Install recommends the idle-compaction setting
  and asks once interactively — every forced reinstall asks again; and,
  Doctor row and README only, install writes nothing — a user who skips
  the note meets compaction they did not ask for. (D290, 2026-10-30)
- Declined alternative, Write the idle-compaction key anyway and say the
  client is older — install cannot always read the client's version and
  would then write and say nothing. (D304, 2026-10-31)
- Declined alternative, No send-back off the hooks door, the worker
  visibly ended and the next leg a recovery leg — a pipeline with no
  second leg of that role never gets its checkpoint; and, The harness
  passes the checkpoint text at retire under its own stamp — a harness
  has no model, so its checkpoint is the work's own words relabelled.
  (D291, 2026-10-30)
- Declined alternative, Every exit without a checkpoint sent back once,
  signal or not — the timeout is paid twice; and, The spawner says cut or
  finished at retire — a harness that never says cut lands on the double
  timeout. (D292, 2026-10-30)
- Declined alternative, Refusing a ticket whose parent no hook registered
  — the abandoned axis of the unknown-parent question: a one-line harness
  grows a registration step, and the store would be checking an identity
  it has no way to vouch for. (D293, 2026-10-30)
- Declined alternative, A declared-parent registry row written by the
  ticket door and reused by later tickets — the store would write a
  session it never saw, and two mains declaring one id share a row; and,
  Both the row and the per-worker copy — the invented row remains.
  (D294, 2026-10-31)
- Declined alternative, A `claude -p` child carrying both identities with
  the ticket's on top — the first moment spent twice; and, The hook wins
  and the ticket serves hook-less CLIs only — a Codex main's `claude -p`
  workers land unparented in the main lane as "main". Since D410 a Codex
  main from 0.167.0 with its hooks trusted registers itself, and since
  D416 an Antigravity CLI main from 1.5.3 with its named hook; the reason
  still holds for a Codex or Antigravity CLI main whose hooks do not
  run, and the ticket still wins in a child. (D295, 2026-10-31; its
  reason narrowed per D410 and D416, 2026-11-09)
- Declined alternative, Only a named checkpointer's rows count as in
  effect, the stranger's listed apart — a legitimate unnamed
  technical-writer leg waits in the apart list too; and, The writer on the
  row and nothing more — a model-less harness resumes from the poison with
  nothing in the reply saying so. (D296, 2026-10-31)
- Declined alternative, Phantom retirement at the parent's next start or
  next ticket — a parent that never returns leaves the phantom live
  forever; and, Never retired on its own, ages shown and a command to
  retire by hand — every model-less harness picks its own silence
  threshold. (D297, 2026-10-31)
- Declined alternative, A first-moment file named in the ticket's
  environment, read by the CLI's managed instructions file — a user who
  did not let install manage that file gets a worker that starts cold,
  N29 unmet silently; and, Ids in the ticket and one fetch — no record
  that the worker read them. (D298, 2026-10-31)
- Declined alternative, Never cut and no cap, the checkpointer owns the
  size — the chain grows every leg; and, Cut at a cap named in the ticket
  — drops the review the leg was spawned to act on. (D299, 2026-10-31)
- Declined alternative, A run export of every row of every leg always — a
  30-leg run with shell trails is tens of megabytes and every importer
  takes the secrets risk; and, No run form, a run filter on the existing
  forms — the summaries form could not resume a run. (D300, 2026-10-31)
- Declined alternative, Bounds on the run's registration reported when
  crossed — a run opened with no bounds gets the facts anyway, so the
  facts are the floor; and, Convergence as the harness's business alone
  with no facts — the field report's case. (D301, 2026-10-31)
- Declined alternative, A declared checkpoint shape the store checks —
  every brief author writes a schema; and, No grammar anywhere, the
  harness never parses the checkpoint — the checkpoint is where the
  honest "not done" lived. (D302, 2026-10-31)
- Declined alternative, Running on an unreadable ticket as if none were
  present — the rows land in the main lane; Registering with what was
  read and letting the worker work — work done on a guessed brief; The
  spawner refusing to spawn on a ticket it cannot read — damage happens
  between mint and read. (D303, 2026-10-31)
- Declined alternative, Every subagent a leg with a key minted from its
  role — the ceremony spent on every grep; and, Every subagent a leg with
  the send-back only under a key — the main session's leg count mixes
  lookups and work. (D305, 2026-10-31)
- Declined alternative, The cold start for a worker at an unreachable
  store — rows with a writer and a parent but no first moment; and, A
  checkpoint queued by the door until the store returns — a second writer
  path with its own failure modes, and the spawner already holds the
  text. (D307, 2026-10-31)
- Declined alternative, A run listing in the status tool, or a run-lookup
  tool of its own — a ninth tool for what the query reaches once the rows
  carry the run. (D309, 2026-10-31)
- Declined alternative, One store always by rule, or a store per worker
  with the run's store the index — the topology was deferred to the
  design pass and then ruled: a worker writes into the project's store, as
  a worktree session does; a worker elsewhere comes back by the handoff;
  and, Leaving the topology to the build bound by D310 alone — the
  builder would choose and the gate would check the bound. (D310, D323,
  2026-10-31)
- Declined alternative, The inner run's workers joining the outer run as
  its legs — the outer run's facts mix two harnesses' work; and, Nesting
  refused — forecloses the case the visionary named. (D311, 2026-10-31)
- Declined alternative, Nothing beyond the harness's timeout for a stuck
  leg — the agent's lookup could not answer "why is the run slow" without
  the id and the registry table. (D312, 2026-10-31)
- Declined alternative, Cutting the first-moment row at the insert tool's
  cap — the reconstruction loses the pasted tail; and, An uncapped plain
  row — no preview for search to see. (D313, 2026-10-31)
- Declined alternative, A hook on the Agent tool call that denies the
  spawn while the store is unreachable — documented for tool calls
  generally, not for the Agent tool, an inference until tried; and,
  Spending the stop hook's one send-back on delivering the brief — the
  work done twice. (D314, 2026-10-31)
- Declined alternative, The door starting no worker on a stranger's
  checkpoint and returning the flag to the spawner — a harness gate on
  every poisoned key; and, The writer name alone in the first moment — the
  worker trusted to notice what the store already knows. (D315,
  2026-10-31)
- Declined alternative, Sending a door-less worker back once regardless —
  one wasted run per such leg; and, The spawner writing the checkpoint
  from the worker's output — closed by the rule that the main agent never
  writes a leg's checkpoint. (D316, 2026-10-31)
- Declined alternative, The process number alone for liveness, the reuse
  recorded as a known limit — a stranger that inherits the number keeps a
  phantom live until the host reboots. (D317, 2026-10-31)
- Declined alternative, The skeleton carrying each first moment's preview
  only — a reviewer loses the pasted tail; and, Whole with no warning —
  the exporter is not always the spawner. (D318, 2026-10-31)
- Declined alternative, Everything the door writes protected from the
  valve — the growth per worker then bounded by nothing. (D319,
  2026-10-31)
- Declined alternative, A hooks-door key bound only by the leg's own first
  write — a leg that forgot everything leaves no record of having had a
  key; and, The harness's to keep unambiguous — the store records the
  wrong key on both when the practice slips. (D320, 2026-10-31)
- Declined alternative, A binding checkpoint cap, every over-cap write
  refused with the shape asked — a leg that cannot write under it ends
  without a checkpoint, and a legitimate long state has no way in.
  (D321, 2026-10-31)
- Declined alternative, Access control on the store — the store has
  none and gains none here: an agent, harness or process it never
  registered writes through any door and is refused nothing; the control
  is the trace every such row carries (when, where, how, who, what), and
  readers judge validity or filter, never treecontext; "too much" in the
  visionary's words. (D293, 2026-10-30)
- Declined alternative, Treecontext owning the harness's parts — its
  timeout, its brake, its human gate, its convergence rule, its
  checkpoint grammar and its reason for closing a run are the harness's
  to build; treecontext shows the facts (leg count, checkpoints, run age,
  sizes, each live leg's start and last write) and judges none of them.
  (D292, D301, D302, D312, 2026-10-31)
- Declined alternative, One approval for the whole treecontext server in
  a client — Codex's default approval, agy's `mcp(treecontext/*)` or a
  wildcard in Claude Code's allow list would let a worker clear, delete,
  import and merge unasked; the four tools that read and write are
  approved one by one in all three clients, and the other four go on
  asking, refused in a headless run. (D381, D383, D390, 2026-11-07)
- Declined alternative, A worker flag to skip orientation — the server
  reads the ticket it already trusts, and the instruction block names
  the worker's first line, so no client needs a flag. (D382, 2026-11-07)
- Declined alternative, Asking at install whether to approve the tools —
  install often runs with `-y`, from scripts or by agents, where nobody
  can answer; install approves, says so in one message, and names the
  way back. (D390, 2026-11-07)
- Declined alternative, An installed dispatcher skill — install's
  approvals and the ticket door make most of its work unnecessary; the
  README carries a short example to copy instead. (D388, 2026-11-07)
- Declined alternative, Leaving a worker's environment by a prefix rule —
  stripping every `CLAUDE_CODE_` variable would also strip the client's
  own configuration (`CLAUDE_CODE_USE_BEDROCK`) and break a `claude -p`
  worker; the door names each session variable it leaves out, client by
  client. (D389, 2026-11-07)
- Declined alternative, Keeping curated dedup global for workers — only
  the hit's reply and the pointer flags fixed, identical text staying one
  row store-wide: a worker's write would still leave no row in its own
  lane, the record D288 promises it; and, Scoping every writer's dedup by
  lane at once — a hooks-door leg shares its parent's session, so a
  session-scoped index cannot reach its lane before the workflows of
  `0.1.0-beta.5`. (D391, 2026-11-09)
- Declined alternative, Redacting a failed run's error tail — false
  confidence: a scrub's patterns miss the key shapes of the very CLIs
  that write there (the repository's own release scan, matching `sk-`
  and eight letters or digits, misses `sk-ant-` and `sk-proj-` keys), and
  a reader told the tail was scrubbed trusts what slipped through; and
  design decision 2: capture is never filtered, the run's tool-output
  rows carry the same secrets unredacted, and the control is at the
  sharing boundary, where the skeleton's reply names the legs whose
  summary row holds an error tail; and, The tail moved to an evictable
  row of the door's capture — against the owner's "carried wherever the
  summary goes". (D398, D384, 2026-11-09)
- Declined alternative, A tree kill on Windows at the cut (`taskkill /T
  /F`) — raised by the review and not in the consensus adopted; the
  README states that on Windows only the direct child is ended. (D393,
  2026-11-09)

- Declined alternatives, the harness beside a workflow — strictly
  workflows, the harness no actor and its reading of workflow runs left
  unstated on the fence; the harness as a first-class driver, launching or
  supervising workflows or mixing its own legs with workflow agents in one
  run. (D479, 2026-11-15)
- Declined alternatives, a briefed subagent's run — the brief's run only,
  the workflow's run then listing only the launch's unbriefed subagents,
  against D487; the workflow's run only, a brief naming a role and a key
  and no run, checkpoints carried by key alone, which changes what a brief
  is. (D499, 2026-11-16)
- Declined alternatives, a naming prompt — a one-line prompt at session
  start or at the launch asking the dispatcher to label its subagents
  (paid in every session, most of which launch no workflow;
  unenforceable); the abandoned axis's other options are under D502.
  (D501, 2026-11-16)
- Declined alternatives, a brief for the catch-all role — scope the brief
  to the next workflow the session launches (a new feature with open
  corners: a `/clear` between the brief and the launch, two workflows at
  once, up to one checkpoint in effect per subagent under the one key;
  departs from the ruling of 2026-11-11 and from D500); accept it with a
  warning and a doctor row (the mis-catch of issue #14 still happens); no
  refusal at all, the lifetime ruling carrying all of it. (D502,
  2026-11-16)
- Declined alternatives, a brief's lifetime — a brief handed out only in
  the session that wrote it and those that follow it through a `/clear`
  (stops the days-later mis-catch; a piece of work of several days pays a
  re-brief each day, against D499's run spanning stages); a brief that
  goes quiet after a set time unused (needs a number nobody has, and a
  mis-catch inside the window still happens); a brief ending with one
  workflow launch, the punch list's first option (P14-2), ruled out before
  the options were put because D499 and D500 have a brief's run outlive a
  launch. (D505, 2026-11-16)
- Declined alternatives, identical notes from many subagents — a row in
  each lane with a reply that also names the lanes holding the identical
  text (extra text in every such reply, growing with the number of twins);
  today's behaviour kept, one surviving row in the first writer's lane.
  (D511, 2026-11-16)
- Declined alternatives, a workflow that starts no subagents — a run
  recorded with no line beside the result; no run at all, the launch and
  the result left as an ordinary tool call in the main agent's lane.
  (D521, 2026-11-16)
- Declined alternatives, reading a run of a thousand — one line for every
  subagent, a page at a time (nothing behind a count, about 20 pages to
  see the run, the unstopped ones wherever they fall); the whole listing
  written to a file with the counts returned (where the threshold sits is
  unsettled, and a run of 64 would cross a low one). (D522, 2026-11-16)
- Declined alternatives, a relaunch — two runs, linked, the relaunch
  listing only what ran; one run with the relaunch unmarked. (D524,
  2026-11-16)
- Declined alternatives, a workflow inside a workflow — a run inside a
  run, read from the top like the tree of D507, falling back to one run
  where the grouping cannot be learned (the fuller picture, resting on
  something unverified); nesting left as it falls and deferred on the
  fence. (D527, 2026-11-16)
- Declined alternatives, an idle run in the packet — only what the journal
  knows and the last-heard time, the client's status word not passed on;
  the wording left as ruled, "running", with an idle run noted on the
  fence. (D529 amends D491, 2026-11-16)
- Declined alternatives, an old brief for the catch-all role — the brief
  keeps working until its run is closed, listed among the briefs in effect
  with a note that a new one like it would be refused. (D532, 2026-11-17)
- Declined alternatives, a brief for a built-in type — accepted with no
  warning, D505's reporting the only safeguard; refused like the catch-all
  role, which ends today's use (the `beta.3` smoketest's briefed leg ran
  as a `general-purpose` subagent). (D534, 2026-11-17)
- Declined alternatives, a background leg's pointer — kept declined for
  `0.1.0-beta.5`, the line for workflows only, D369 untouched. (D535
  amends D369, 2026-11-17)
- Declined alternatives, the size of the line beside a result — the
  client's cap on what a hook adds, about 10000 characters (names about
  150; the number is the client's); 1000 characters (names about 12); and,
  from D498, counts and how to read only, and a pointer for every subagent
  as a leg gets today. (D538 amends D498, 2026-11-17)
- Declined alternatives, a run nobody could be named for — "settled
  unknown", the interviewer's description of the state, never put as
  wording and replaced by the visionary's "never identified"; a fourth
  word, "unnamed", kept beside these for rows written before
  `0.1.0-beta.5` (see D541). (D540, 2026-11-17)
- Declined alternatives, old runs recorded as unnamed — "unnamed" kept for
  rows written before `0.1.0-beta.5` that the records cannot settle, as
  D518 had it (two words for one state); from D518: report only, the
  doctor counting them and nothing changed; leave them and say nothing
  beyond one line in the upgrade notes. (D541 amends D518, 2026-11-17)
- Declined alternatives, an agent closing a workflow's run — accepted and
  flagged, the run reading as closed early by that agent by name and the
  line beside the result saying so; the main agent allowed and a subagent
  refused, as a subagent is refused the main agent's pointer
  (`features/journal-orchestration.feature:372`). (D542, 2026-11-17)
- Declined alternatives, a close from the command line — the developer
  allowed from the command line with a reason and a harness refused, the
  run reading as closed by hand by the developer and its unfinished
  subagents settled at that close (deferred, D544); a close allowed only
  once the run is idle, which needs a rule for what counts as idle that no
  ruling gives. (D543, 2026-11-17)
- Declined alternatives, a default subagent's search — its whole run,
  every other subagent of the same workflow searched with its own lane (a
  later subagent finds what earlier ones found; 64 lanes searched in a run
  of 64); as today by role, no new rule. (D545, 2026-11-17)
- Declined alternatives, a subagent whose stop never came — "cut"
  everywhere, a workflow subagent with no stop event reading "cut" too
  (reverses the wording of D494 and D536, and claims an interruption the
  journal never saw); timing only, the Agent-tool subagent settled sooner
  and keeping "cut" (two words for one state); the same words at today's
  timing, which survives only as the branch taken when the client's events
  do not show it; left as today; the interviewer's first recommendation,
  "cut" retired outright, withdrawn before it was recorded when the check
  below refuted its premise. (D547 amends D328, 2026-11-17)
- Declined alternatives, the upgrade pass and the first session — the
  session starts at once and the pass runs behind it, a run not yet
  reached reading "not yet known" until it is; nothing at the upgrade, the
  doctor counting the runs that wait and the pass run when asked. (D548,
  2026-11-17)
- Declined alternatives, many subagents under one key — the same with a
  warning beside the result whenever more than one subagent of a briefed
  type ran in one launch, saying several checkpoints are in effect under
  one key and how to bring them back to one; a fan-out of a briefed type
  handed the brief and asked for no checkpoint, which changes what a brief
  promises. (D549, 2026-11-17)
- Declined alternatives, the lanes with no summary — the lanes themselves
  named on every ordinary reply, newest first, while there is room; only
  the lanes that ran around the time of the returned hits named, with a
  count when the search returns nothing. (D556, 2026-11-18)
- Declined alternatives, summaries for old lanes — a copy at the upgrade,
  each old lane given the structured reply its records hold as its
  summary; nothing at the upgrade, the doctor counting what could be
  filled in and the copy run when asked. Old lanes are left as they are,
  only new runs getting the reply as the summary (the visionary's first
  position, taken up on 2026-11-28). (D558 reversed by D1460, 2026-11-28)
- Declined alternatives, the order a store can give — one exact order
  across all lanes, any two rows of any two agents comparable (promises an
  order the client's events do not give, and a worker's rows from another
  machine carry that machine's clock); each lane's own order only, with
  nothing said of laying lanes side by side; from the interviewer's first
  wording, the order inside a lane exact even for rows written in the same
  instant, withdrawn when time became the only ordering. (D560,
  2026-11-18)
- Declined alternatives, the journal unable to save — the main agent told
  as soon as the journal stops recording and again when it has caught up,
  so the developer may pause the workflow; nothing said when everything
  was recovered, only a real loss reported. (D564, 2026-11-18)
- Declined alternatives, asking a subagent for a summary — from D485,
  every workflow subagent asked and only the briefed sent back, which
  stood until this entry; briefed agents only asked and sent back was
  D485's first road not taken and is now the ruling. (D583 amends D485,
  2026-11-18)
- Declined alternatives, the packet when runs do not fit — from D539, the
  subagents giving way first, and a fixed share of the room for each
  section; every open run always named, as D539 had it, with no rule for
  when their lines do not fit. (D584 amends D539, 2026-11-18)
- Declined alternatives, workflow summaries in a handoff — from D567,
  included behind the secrets warning, and included as today; every
  workflow subagent's summary left out, the briefed ones too, as D567 had
  it. (D586 amends D567, 2026-11-18)
- Declined alternatives, a workflow run's export — the acknowledgement a
  whole export asks for, required of a workflow run's default export too.
  (D589, 2026-11-18)
- Declined alternatives, a stalled subagent started again — D523's first
  branch, one subagent with two attempts in one lane, which needed the
  client's events to join them and they do not. (D611 amends D523,
  2026-11-18)
- Declined alternatives, the breadcrumbs of a search — the main agent's
  ordinary search also covering the whole trails of the subagents of the
  workflows it launched (a run of hundreds crowds the main thread's own
  results); the ordinary search widening by itself only when it finds
  nothing (a weak match in the main thread still hides the better one).
  (D553 amends D551, 2026-11-18)
- Declined alternatives, a search that misses everywhere — what the
  journal hands back when a search misses everywhere: a list of the runs
  to walk without matching words, shown on a thin or empty result; the
  same pointers on every reply; a line saying a miss is not proof, with no
  list — the visionary's reframe was that an agent searches again with
  other words and the developer redirects it. (D557 amends D554,
  2026-11-18)
- Declined alternatives, a deferral taken up, curated dedup in a
  hooks-door leg's lane — deferred on 2026-11-09 until workflows, and
  ended there: each subagent's identical note lands in its own lane. (D392
  reversed by D511, 2026-11-16)
- Declined alternatives, a deferral taken up, a session's end — a
  SessionEnd hook was declined on 2026-11-09 until session liveness was
  ruled once, with workflows, and it was: a session reads as ended at a
  plain exit, with the reason the client gave. (D395 reversed by D519,
  2026-11-16)
- Declined alternatives, a deferral taken up, an Agent-tool subagent sent
  back to hand back its report when it is a briefed leg or a /clear comes
  between its two stops — deferred on 2026-11-29 until a driven recording
  of a briefed leg sent back; the recordings of Claude Code 2.1.335 show
  it, and it ended there: the hand-back is held for a leg its own first
  stop retired and is its one summary at its next stop, the first stop's
  row its history and its end the first stop's, and across a /clear the
  stopped registration is found along the chain. (D1583 reversed by
  D1765, 2026-12-03)
- Declined alternatives, a deferral taken up, a session id read as
  ambiguous on Windows — deferred on 2026-11-18 until the beta tester
  answered; his answers showed a defect, and it ended there: where
  nothing tells the server its session exactly, the call's own record
  names it, for that call. Two alternatives were left: the id Claude Code
  puts in the server's environment, which by its own documentation stays
  at the first id after a /clear, and a search upwards through the
  server's parents. Still open, and in no entry of the build: a /clear on
  Windows is not linked to the session before it, until the tester's
  machine shows what a reload of the window sends. (D598 reversed by
  D1815, 2026-12-24)

- Declined alternatives, a deferral taken up, a self registration's stop
  moment — declined on 2026-11-09 until session ends were ruled, and
  ended there: a session's own end is recorded from the client's
  session-end event, at a /clear too, and a /clear settles the
  subagents the Agent tool started and leaves a workflow's alone. (D396
  reversed by D637, 2026-11-18)
- Declined alternatives, how rows are written and read — each row
  written at once and on its own with no single clock or lock shared by
  the writers, and rows held in memory before they are stored: heard at
  the electives as ideas for a later state, binding nothing. (D562
  reversed by D629, 2026-11-18)
- Declined alternatives, a deferral ended, an imported store naming the
  opener of a run read as "never identified" — matched by the session id
  the file claims, held past beta.5 until a recording of a session on
  another machine existed; ended on 2026-11-28: a store imported from
  another machine never changes who this store's own rows say opened or
  closed a run, its account kept as the file's claim. (D1306 reversed by
  D1465, as D1462 has it, 2026-11-28)
- Declined alternatives, a deferral ended, a run whose session the
  journal never identified, noticed gone — settled as "never identified"
  by a later build, writing the client's process onto the run row or the
  server noticing its own client gone, held past beta.5; ended on
  2026-11-29 by the owner's narrowing: such a run reads "not yet known"
  unless that session's end reaches the journal or this store's own
  records later name the opener, said as a limit; the server's notice at
  its exit stays open for beta.6 as an improvement, not owed. (D1305
  reversed by D1581, as D1580 has it, 2026-11-29)

## Sanctioned changes

- **The docket backport** — adds a ruling-id tag to every scenario in
  the thirteen charter feature files, rewrites this fence into the dated
  grammar, and cites rulings on every ledger row; it changes no scenario
  text and no verdict. Bound scenarios touched: none. (D130, 2026-09-28)
- **The handshake may say "checkpoint"** — journal-agent-surface "the
  lexical backend never advertises machinery it lacks": the step "no
  checkpoint or summarize instruction appears" rewords to "no tree-era
  checkpoint or summarize machinery is named" (direction: rewords), so
  the agent-written checkpoint of D158 may be taught (D174) while the
  tree-era machinery stays unnamed; the binding narrows to the tree-era
  tool names and checks every tool the handshake names is one the live
  server registers. Bound scenarios touched: that one. (D215 amends
  D14, 2026-10-08)
- **The hackathon re-cut** — adds four feature files
  (journal-reorientation, journal-orchestration, journal-handoff,
  journal-clients) and, in two bound files, new scenarios beside the
  existing ones. Bound scenarios touched: none reworded. Scenarios added
  to bound files: journal-agent-surface "the instructions teach the
  checkpoint protocol", "the instructions tell the agent to show the
  packet first after a clear", "the instructions tell the agent to
  suggest a clear after a chapter summary", "the instructions name
  doctor as the first move when something looks wrong", "the handshake
  stays a card and the long form lives in the skill reference"
  (direction: adds; D174, D188, D173, D179, D210); journal-capture "a stop that asks for a
  bookmark still captures the response" (direction: adds; D156). The new
  scenarios enter the suite through the wip register until bound.
  Revised 2026-10-08: the six named scenarios are bound; none remains
  in the wip register. (D174, D188, D173, D179, D210, D156, D197,
  2026-10-08)
- **A whole export is chosen, not defaulted** — journal-library "the
  whole journal exports through the tool surface": the step "export is
  called with no node id" rewords to "export is called with no node id
  and the whole journal chosen, its secrets warning acknowledged"; and
  design output-shielding "an oversize export is shielded the same way":
  the step "the journal is exported" rewords to "the whole journal is
  exported, its secrets warning acknowledged" (direction: rewords). The
  default export without a node id is the summaries-only handoff (D177,
  ratified by chain D214), so a whole export is a deliberate choice made
  behind the secrets warning; the bindings choose the whole form and
  acknowledge the warning, as the new words say. Bound scenarios touched:
  those two, titles unchanged. (D229, 2026-10-08)

- **Sanctioned change, 2026-10-11.** journal-install, three @D51
  scenarios reworded with the driver switch (direction: rewords, one
  retitles). "the interpreter install chooses can actually run this
  package": the premise "only one of which can load the native database
  binding" becomes "only one of which meets the Node floor and runs this
  package", and its two Then steps say "runs this package" and "cannot
  run it" for "loads the binding" and "cannot load it". "an interpreter
  that cannot load the binding is reported, not tolerated" retitles to
  "an interpreter that cannot run this package is reported, not
  tolerated", its premise reworded the same way. "doctor proves health
  rather than inferring it": the step "the native database binding is
  verified by opening a database, not by comparing versions" becomes
  "the database is verified by opening one and reading its SQLite
  version and FTS5 support, not by comparing versions". The claims —
  install picks an interpreter that can run the package, doctor reports
  one that cannot, doctor proves by doing — are unchanged; what an
  interpreter must be able to do changed from loading a binding to
  carrying a `node:sqlite` at the floor. Two @D278 doctor scenarios and
  one @D278 storage scenario are additions, not changes. (D278,
  2026-10-11)
- **Sanctioned change, 2026-10-08.** journal-capture "a server
  abandoned by its client shuts down instead of spinning": the step "the
  server's next diagnostic write lands on the dead stream" rewords to
  "the server's next warning lands on the dead stream" (direction:
  rewords). Under D258 a serving server writes its diagnostics to the
  log file only, so no diagnostic write can meet the dead stream; the
  write that can is a genuine warning, which the binding provokes with a
  real malformed staged event the drain dead-letters. The claim, a dead
  peer earns a swallowed write or a shutdown and never a storm, is
  unchanged. Bound scenarios touched: that one, title unchanged. (D258,
  2026-10-08)

- **The beta.3 subagent corpus** — adds three feature files
  (journal-legs, journal-workers, journal-runs) and scenarios to
  journal-install, journal-reorientation and journal-storage; changes no
  existing scenario text and no verdict. Bound scenarios touched: none.
  (D282, 2026-10-29)
- **The headless build** — rewords five bound scenarios:
  journal-install "a forced reinstall rewrites only the agent it names"
  (the canonical registration is what install owns; the developer's
  pinned store survives) and "uninstall removes everything install
  wrote and nothing else" (adds the permission rules install added);
  journal-agent-surface "every channel teaches the same session-start
  protocol" (adds the worker's line); journal-workers "a worker is
  retired at exit and its last output is the summary row the pointer
  names" (adds the error stream, and nothing from it on a clean exit);
  journal-clients "doctor reports <client> as a client that <mode>"
  (adds an Antigravity CLI row) (direction: rewords). It adds, to bound
  files, new scenarios beside the existing ones: journal-install (D381,
  D383, D385, D386, D390), journal-agent-surface (D382), journal-workers
  (D384, D389), journal-clients (D387, D388, D390). The new and reworded
  scenarios enter the suite through scenario-scoped wip entries until
  their units bind them. (D382, D383, D384, D385, D389, D390,
  2026-11-07)
  Unit 2 rewords one of its own new scenarios: journal-install
  "turning tool approvals off and on again in <client> touches only
  what install wrote", whose last Then read "shows the four approved
  again"; it now reads "shows install's grants back for each of the four
  that no rule of the developer's decides". The literal words could not
  hold beside a developer's rule under D390's "the developer's own rules
  always win": every example row names a rule of the developer's over
  one of the four, which install never writes over or beside (owner,
  2026-11-08: "yes, make the rewording") (direction: rewords).
  (D390, 2026-11-08)
- **The seven rulings of 2026-11-09** — the owner's "Adopt all
  (Recommended)" on the seven questions the headless build left. It
  rewords seven bound scenarios (direction: rewords).
  journal-session-echo: "a dedup-hit echo cannot re-stamp the older
  original", whose Given read "a new identical insert from another
  session that deduplicated onto it" and now reads "… from another
  session of the same lane …"; and "identical concurrent inserts from two
  sessions disclose their ambiguity", now "… from two sessions of one
  lane …", its Given "two sessions that insert identical content within
  one correlation window" now "two sessions of one lane that …" (D391: a
  hit's echo changes the survivor only within its own lane, and a
  worker's identical insert is no hit at all). The design tier's
  flat-store-dedup: "curated notes keep global idempotent dedup across
  sessions", now "curated notes keep idempotent dedup across sessions of
  one lane", and "a dedup hit re-arms resume-pointer tags on the
  surviving note", now "a dedup hit in the surviving note's own lane
  re-arms its resume-pointer tags", the header naming D391; their steps
  are unchanged and stay bound, both bindings inserting with no session
  named, in one lane (D391). journal-workers: "a <worker> worker under a
  <parent> parent writes into its own lane with its role as writer"
  loses its Antigravity row, never bound (the fence's Antigravity CLI
  entry, D370 amended by D383); "a parent no hook registered is carried
  on each worker's registration as declared, never as a row of its own"
  becomes the outline "a parent no hook registered, a <main> main, is
  carried …", with Codex CLI and Antigravity CLI mains spawning through
  `treecontext run` with `--parent` and `--parent-cli`, its Given, its
  When and its second Then reworded (D294). journal-agent-surface: "the
  first message the ticket door composes for <case> opens with the line
  the block names" gains the row "a worker run once more for a missing
  checkpoint" and the tag @D291 (D382). It adds, to bound files:
  journal-orchestration "a dedup hit's reply names the surviving row's
  writer and lane and says nothing landed in the caller's" and "a dedup
  hit never arms another lane's resume pointer" (D391); journal-workers
  "a <second> writing the same text as <first> leaves its own row in its
  own lane" (D391), "a worker ended by <signal> leaves no process of its
  group running" (D393) and "a background process the worker left
  writing to its error stream is not cut off when the run settles"
  (D397); journal-runs "the export's reply names the legs whose summary
  row carries the end of an error stream, and no other" (D398). The new
  and reworded charter scenarios enter the suite through scenario-scoped
  wip entries naming their unit, 7a for the store and the export, 7b for
  the doors and the hooks; the outline that gained a row is held with its
  bound rows by its title. Five step definitions the rewording left with
  no consumer are removed. Unit 7a's review adds two more to
  journal-orchestration, the store's writers D391 reaches that no
  scenario held: "a dedup hit's echo from another lane leaves the
  surviving row's writer and lane as they were" (the drain's echo heal)
  and "a dedup hit from another lane records no reference on the
  surviving row, and the reply says so" (D391, D169), both bound through
  the tools, the real post-tool-use hook and the drain, the survivor read
  with SQL. (D391, D382, D393, D294, D397, D398, 2026-11-09)

- **Gemini CLI retired** — the owner's "go ahead and remove gemini stuff
  too", after "gemini has been deprecated by google - only agy". It
  amends four bound scenarios and removes two (direction: rewords and
  removes). journal-clients: the outline "doctor reports <client> as a
  client that <mode>" loses its Gemini CLI row ("copies the hooks into
  its own translated configuration") and gains the tag @D399; "a
  translated Gemini copy that matches reads present and consistent" and
  "a translated Gemini copy that drifted reads inconsistent with its
  remedy" are removed, no copy being written any more; "a teammate on
  another agent reads and writes through the tools" (@D152), whose Given
  read "a teammate on Gemini CLI with the treecontext server configured
  and no hooks", now reads "a teammate on Antigravity CLI …", its promise
  that no capture is promised kept, and gains @D399. journal-install:
  "a directory Gemini CLI and Antigravity CLI share is not read as both"
  (@D383 @D51), its Given "a machine with Antigravity CLI installed and
  no Gemini CLI", is now "install never wires Gemini CLI, even where its
  own command and files are there" (@D399 @D51), its Given "a machine
  with Antigravity CLI installed, and Gemini CLI's command and its own
  files present", its Thens unchanged. journal-agent-surface: "the
  instruction block tells a worker to skip the session-start routine, in
  one line", whose Given read "… for Codex CLI and for the clients that
  read GEMINI.md", now reads "… for Codex CLI and for Antigravity CLI",
  and gains @D399. It adds, to bound files: journal-install "install
  refuses the experimental flag naming Gemini CLI, saying it is retired",
  "uninstall sweeps what an earlier install wrote for Gemini CLI and
  keeps the developer's own keys" and "the instruction block in GEMINI.md
  is Antigravity CLI's, and goes with Antigravity CLI's uninstall";
  journal-clients "doctor names what an earlier install left for Gemini
  CLI, and the command it names removes that and nothing else". All are
  bound in the same change through the real install, uninstall and
  doctor under a redirected HOME, agy's own `agy mcp list` the other side
  for agy; no wip entry. The two step definitions the removed scenarios
  alone used (the translated copy's Given and its doctor-row Then) lose
  their Gemini alternatives. (D399, 2026-11-09)
- **Codex CLI and Antigravity CLI capture** — the owner's rulings of
  2026-11-09 bringing Codex capture and a Codex main's identity into
  beta.4 ("I would rather slow the release and get it right"; "set a
  minimum codex version in the docs") and agy's hooks with them ("do not
  forget, any changes to tc doctor and install for adequate codex and agy
  hook support"), drafted for the owner's read and revised after the
  adversarial review of 2026-11-09, then the owner's rulings of the same
  day on questions E, H, I and J ("agree"; "why not remove it if it's
  unnecessary?"; "yes"; "yes"). It rewords bound scenarios, removes two
  and removes the experimental flag (direction: rewords and removes).
  journal-install's header, "unverified platforms get the MCP tools and
  nothing else unless you opt in by name", now reads "a client gets the
  MCP tools and nothing else until its capture has been verified live at
  its version".
  journal-install: "an unverified platform gets tools, not capture
  hooks" (@D29) is now the outline "a client below the version its
  capture was verified at gets tools, not capture hooks", rows Codex CLI
  at 0.166.0 and Antigravity CLI at 1.5.2, its When now "install runs",
  gaining @D406 and @D413; "experimental capture is an opt-in by name"
  (@D29) is removed with the flag; "the experimental capture flag without
  a named agent is refused" (@D57) is now the outline "the experimental
  capture flag is refused, saying it is gone and naming each client's
  floor, <named>", rows with no agent name, naming Codex CLI and naming
  Antigravity CLI, gaining @D406; "install refuses the experimental flag
  naming Gemini CLI, saying it is retired" (@D399) is now "install
  refuses an install naming Gemini CLI, saying it is retired", its When
  "install runs naming Gemini CLI"; the
  outline "the server runs in capture mode for <agent> only where its
  capture hooks are installed" gains @D406 and @D413, its final rows
  "Claude Code | as usual | in capture mode", "Codex CLI | at version
  0.167.0 | in capture mode", "Codex CLI | at version 0.166.0 | without
  capture", "Antigravity CLI | as usual, its version reading 1.5.3 | in
  capture mode", "Antigravity CLI | as usual, its version reading 1.5.2 |
  without capture"; "install wires Antigravity CLI for the tools and
  lets a headless agy worker use the four that read and write" gains
  @D413, its Given now naming agy's version, 1.5.3, and its Then "no hook
  of Antigravity CLI's is written" now "no hook of Antigravity CLI's is
  written but treecontext's own named hook".
  journal-clients: the outline "doctor reports <client> as a client that
  <mode>" gains @D406 and @D414 and loses its Given "the installer ran
  without the experimental flag", its final rows "Codex CLI | keeps its
  own hook configuration, where install writes Codex's own block from
  0.167.0 | `treecontext install --agent codex`", VS Code, Cursor and
  OpenCode as before, and "Antigravity CLI | keeps its own hook
  configuration, where install writes a named hook of its own beside the
  developer's from 1.5.3 | `treecontext install --agent agy`"; "a copied
  configuration that matches reads present and consistent" and "a copied
  configuration that drifted reads inconsistent with its remedy" are now
  "Codex's block that matches …" and "Codex's block that drifted …",
  their Givens naming the block this build writes for Codex at 0.167.0,
  the second's remedy `treecontext install --agent codex`, both gaining
  @D407; "without the experimental flag a copying client gets tools only"
  (@D208) is removed, Codex being the only copying client and capture its
  default from 0.167.0, its floor now the reworded @D29 outline and
  journal-install's "install writes no Codex CLI hook where <case> …";
  "every matrix row carries its client, its events, its documentation
  date and one status" (@D153) gains @D412, its last Then "exactly one row
  reading "verified live", Claude Code" now "exactly three rows reading
  "verified live", Claude Code, Codex CLI from 0.167.0 and Antigravity CLI
  from 1.5.3, the rows for Codex CLI and Antigravity CLI each naming the
  client version and date of the recording it rests on"; "doctor's row
  for Antigravity CLI says whether a headless agy worker can use the
  tools" gains @D414, its first row's "read that the tools are its whole
  surface and headless workers can use the four tools" now the rows for
  agy's permission preset, `always-proceed`, `request-review`, none set,
  a value doctor does not know, a settings file that does not parse
  (D414, as recorded live 2026-11-09);
  "the README's headless-workers section carries the steps for <worker>"
  gains @D414, its `agy -p` row's "nothing" left to the developer now
  "under any permission preset but `always-proceed`, allowing every tool
  beyond the four the worker needs, a shell command among them, or
  giving that one run the preset with agy's `--settings`, since agy may
  refuse it and the worker then returns nothing".
  journal-workers: "a <worker> worker under a <parent> parent writes
  into its own lane with its role as writer" gains the row "Antigravity
  CLI | `claude -p`" and @D416, its parent registered through agy's
  recorded SessionStart; the D298 outline's door row "hook-less door of a
  `codex exec` worker" now "door of a `codex exec` worker whose hooks do
  not run", the D298 title "a hook-less worker and a `claude -p` child
  leave the same first-moment row …" now "a worker whose hooks do not run
  and a `claude -p` child …", the D291 title "a hook-less worker that
  finishes without a checkpoint …" now "a worker whose hooks do not run
  that finishes …", and the D342 outline's two rows naming that door
  reworded the same way (D410); the D294 outline's rows are unchanged, a
  comment saying they are now a main whose hooks do not run.
  journal-sidecar: "the trail pane reports what the journal is made of
  without grading it" (@D102) gains @D404 and the Then "each exit row
  says how many of its events took their class from the client's word
  and how many from their text".
  It adds, unbound: journal-install the @D409 list and census scenarios,
  the @D406 outlines and scenarios (wired for capture; no hook below the
  floor or in a file that does not parse; the earlier copy converged;
  uninstall with and without install's record; a developer's hook added
  after install; a reinstall's commands byte for byte; the hook scripts
  kept), the @D413 scenarios and outline (the named hook beside the
  developer's; none written, and why; uninstall, with install's record
  and with it lost; taken back below 1.5.3; switched off by the developer;
  converged), the @D417 list, and the Gemini sweep leaving agy's hooks
  file alone (@D399 @D413); journal-clients the @D407 outline, the @D414
  outline and scenarios, two @D412 scenarios and the agy README
  scenario; journal-capture @D404's four scenarios, five @D408, five
  @D415 and two @D418; journal-orchestration four @D410, one @D409 and
  two @D416;
  journal-workers one @D410, one @D416 and @D403's four; journal-legs one
  @D411; journal-agent-surface one @D412. They enter the suite through
  scenario-scoped wip entries naming their build unit. Every step saying
  an event is as Codex sends it binds to events recorded from Codex CLI
  0.167.0 with its hooks trusted through `/hooks`, and every step saying
  an event is as Antigravity sends it to events and transcripts recorded
  from a real agy `1.5.3`, each kept with its version in that client's
  own directory under tests/fixtures/, redacted and scanned before they
  are committed, never to a payload written by hand; the guard of D402
  holds each to its directory (D409, D417). The fence's Antigravity CLI
  entry and the D30 entry are amended in place, the D153 and D295 roads
  narrowed, and
  Out-of-reach, Deferred and Named-assumption entries added. (D403, D404,
  D406, D407, D408, D409, D410, D411, D412, D413, D414, D415, D416,
  D417, D418, 2026-11-09)

- **The beta.5 workflow cut** — adds four feature files
  (journal-workflows, journal-workflow-continuity,
  journal-workflow-briefs, journal-workflow-reading), every scenario
  unbound and held open in the suite's debt register until its build.
  It changes six bound scenarios at build, and none before it.
  journal-legs "a cut leg leaves its trail and the next leg of its role
  starts as a recovery leg", "a cut leg leaves no checkpoint the store
  wrote" and "a leg left live is retired as cut when its session next
  starts, and the next leg of its role recovers", and journal-runs "a
  leg that left no return is said so, never guessed" (direction:
  rewords): a hooks-door leg whose stop event never came reads as
  "ended without a stop event" and the next leg is told so, the word
  "cut" kept for a worker the journal saw ended by a signal; the third
  of them also gains the earlier settling, when the client's events
  show the subagent is no longer running (direction: adds) (D547
  amending D328). journal-orchestration "a lane's search finds its
  helpers' reports and its imports, never a helper's trail" (direction:
  adds): the reply leaves breadcrumbs to the matches in the helpers'
  trails it did not return and ends with the count of lanes that have
  no summary (D553 amending D551, D556). journal-capture "repeated
  identical events dedup without losing distinct ones" (direction:
  adds): the identical call of two subagents of one session is two
  rows, one in each lane (D509). The Deferred entries for curated dedup
  in a hooks-door leg's lane and for a SessionEnd hook, and the
  Out-of-reach entry for a background leg's pointer, are ended by the
  rulings that took them up and recorded under Roads not taken, as is
  the Deferred entry for a self registration's stop moment (D637);
  journal-legs "until its session restarts, a silent leg reads as live
  with its ages shown" (direction: rewords) is kept as the case in which
  the client's events do not show that the subagent is over, its Given
  saying so (D644); five
  entries that were to reopen in `0.1.0-beta.5`, three Deferred and two
  Out of reach, are deferred again in place. (D547, D553, D556, D509,
  D511, D519, D535, D596, D618, D637, D644, 2026-11-18)

- **The words the beta.5 cut's legs rewording landed in** — journal-legs
  and journal-runs, four bound scenarios, built at unit 2 and corrected at
  its fixes; this completes the beta.5 workflow cut entry above, which
  named the scenarios and the direction and not the words. The feature's
  opening paragraph, "that is cut leaves its trail", reads "whose stop
  event never came leaves its trail" (direction: rewords). "a cut leg
  leaves its trail and the next leg of its role starts as a recovery
  leg" retitles to "a leg whose stop event never came leaves its trail
  and the next leg of its role starts as a recovery leg", and its Then
  step "says its predecessor was cut" to "says its predecessor ended
  without a stop event" (rewords). "a cut leg leaves no checkpoint the
  store wrote" retitles to "a leg whose stop event never came leaves no
  checkpoint the store wrote"; its Given "a builder leg cut with no
  checkpoint" becomes "a builder leg killed with no checkpoint and no
  stop event sent", and its Then "shown as cut" becomes "shown as "ended
  without a stop event"" (rewords). "a leg left live is retired as cut
  when its session next starts, and the next leg of its role recovers"
  retitles to "a leg left live is settled as ended without a stop event
  when its session next starts, and the next leg of its role recovers";
  its Given gains "and no event of the client's showing it is no longer
  running", so the scenario now holds only where the client's events do
  not show the leg over (direction: rewords, and narrows by that Given),
  and its two outcomes read "ended without a stop event" for "cut". The
  earlier settling the cut entry said this scenario gains is a scenario of
  its own, "a leg whose stop event never came is settled when the Agent
  tool's return shows it over, before any session start" (direction:
  adds; @D328). journal-runs "a leg that left no return is said so,
  never guessed": its Given "written by a builder leg that was cut after
  writing it and left no summary row" reads "written by a builder leg
  whose stop event never came after writing it and that left no summary
  row" (rewords). The claims — a leg's trail and its checkpoint survive
  its end, the next leg of the role recovers, no exit time is guessed —
  are unchanged; what changed is the word and the evidence: "cut" is kept
  for a worker the journal saw ended by a signal. Bound scenarios
  touched: those four. (D547 amends D328, D644, 2026-11-19)
- **The default byte budget is 256 MiB** — journal-storage "the byte
  budget defaults to a size a sprint of subagents can fill": the step
  "the byte budget it reports is 128 MiB" reads "256 MiB" (direction:
  rewords, a literal). The visionary's ruling, now that subagents multiply
  a session's content without multiplying the session count; a budget a
  developer stated in the config file keeps its value. Bound scenarios
  touched: that one, title unchanged. (D687 amends D141, D688,
  2026-11-19)
- **The beta.5 charter pass to the recordings** — in the four workflow
  feature files, made on 2026-11-20 after the first units ran against
  recorded Claude Code sessions; every scenario touched was held unbound
  in the suite's debt register when it was reworded, so the pass changes
  no bound scenario, and this entry records it so the owner reads the
  words in one place. (1) Literals no recording holds are reworded to the
  recordings, where the meaning holds (direction: rewords): in
  journal-workflows, a main agent's 5 tool calls read 3 and the final
  messages "no issues found", "CSRF token mismatch" and "2 files
  changed" read "done1", "done2" and "done3" in the main lane scenario;
  a workflow of 3 subagents still running reads 8; "found 5 callers" and
  3 new calls after a resume read "found 3 callers" and 1; the named
  type's final message "no issues found" reads "r1" and a brief for the
  "builder" role reads "reviewer"; the D560 outline's main agent's 10
  calls and each subagent's 5 read 3 and 2. In journal-workflow-reading,
  the briefs-give-way scenario, the default handoff outline and its
  scenario of an unbriefed reply, the prompt that travels only in a whole
  export, a default subagent's search by name and a match held only in a
  trail, each reworded to words a recording holds. In
  journal-workflow-continuity the kill outline's row 1|0|1 reads 3|0|3,
  the recorded kill. In journal-workflow-briefs the outline row of 1
  reviewer and 0 default subagents reads 2 and 0 (D693). (2) The cap
  outline's row of 400 characters reads 620, a length the line can reach,
  the shortest such line being 615 (direction: rewords, D695). (3) 49
  rows at 64, 200, 500, 800, 1000, 5000, 10000, 20000 and 40000 are
  removed from 30 outlines, the extreme sizes leaving the contract
  (direction: narrows, D665, D689; the Declined entry above holds the
  reason). (4) One scenario, a workflow that runs across `install --force`
  while the older server still holds the store, is added to
  journal-workflow-continuity, the interviewer's draft, with no steps yet
  (direction: adds; D695, D706). Bound scenarios touched: none. (D693,
  D695, D665, D689, D706, 2026-11-19)
- **The eight outlines of one row become plain scenarios** — in
  journal-workflows, journal-workflow-continuity and
  journal-workflow-reading, the outlines of D513, D564, D579, D645,
  D573, D545, D551 and D589 lose their rows at 64, 1000 and 64 calls
  (direction: narrows, as the 49 rows before them, D665) and become
  plain scenarios at the row of 1 they kept, its values written into
  their titles and steps, a plural made singular where the number is 1
  (direction: rewords). The steps already bound for the row of 1 keep
  their bindings, their patterns made singular with the words; the
  rulings' spread lines are withdrawn, a spread naming only an outline
  (D732 to D740). Bound scenarios touched: none was wholly bound, each
  outline being held in the suite's register for its larger rows; the
  plain scenarios of D564, D579, D645 and D573 are wholly bound by the
  steps their row of 1 already had and leave the register, the other
  four stay in it. (D694, D732, 2026-11-20)
- **A close asked from the command line reads as the doors that exist**
  — journal-workflow-continuity "<asker> asking from the command line
  to close a workflow's run is refused with the same reply" reads
  "<asker> asking <door> to close a workflow's run is refused with the
  same reply", its rows an external harness through the library and an
  agent through the tools (direction: rewords). The command line has no
  close of a run; the developer's close by hand stays deferred (D544).
  Bound scenarios touched: none. (D754, 2026-11-20)
- **The packet's clip of a long chapter, and a number of subagents a run
  can reach** — journal-workflow-reading "with <stuck> runs stuck open
  for days the most recently heard from are named and the others
  counted in one line": its last step "the packet carries the chapter
  summary and the bookmark whole" reads that the packet carries the
  chapter summary's first line clipped at 280 characters and the
  bookmark's at 200, each with its length in full and the way to fetch
  it, and cut no further for the runs (direction: rewords, to the clip
  the packet has made since its first release). "the list of subagents
  not yet ended has no number of its own": 20 subagents not yet ended
  read 16, the most the client runs at once (direction: rewords).
  Bound scenarios touched: none. (D769, D770, 2026-11-20)
- **Every subagent's start and stop wait out an outage** — journal-legs
  "a leg through the hooks door starts cold when the store is
  unreachable, and the gap is marked" reads "a leg through the hooks
  door that starts while the store is unreachable waits out the outage,
  and its start is written late": its last step, no first-moment row and
  a capture-gap marker naming the dropped event, reads the builder's
  first-moment row written with the time its start happened and no
  capture-gap marker at its start. "a leg whose start was dropped stops
  unasked and its summary still lands" reads "a leg whose start and stop
  wait out an outage stops unasked and its summary lands after its
  start", its Given a builder leg whose start waited out an unreachable
  store, its stop made while the store is still unreachable, and its
  last step the builder's first-moment row and then its summary row in
  the order their events happened (direction: rewords; the start that
  is dropped becomes a start that waits, as a workflow subagent's does,
  D564). Bound scenarios touched: those two; both are held in the
  suite's register until the build round that makes the hooks wait for
  every subagent lands, their old step definitions removed with no
  consumer left. (D741 amends D314, 2026-11-20)
- **The read list of 2026-11-20, approved whole** — the sixteen
  proposals of `docs/review/beta5-read-list.md`, each written as the
  list has it (D785, D788). journal-workflow-reading: the packet's
  scenario of open runs gives the status word "running" for "r7" and
  carries no status word for it (rewords; D749's other words wait for a
  client that gives one); a read of an open run is of a run the client
  still lists as running after a /clear, last heard from at its last
  tool call (rewords); the D567 outline's row 2|3|3|0 reads 1|2|2|0
  (rewords, one run line); D568's run is 8 subagents, 6 with a summary,
  2 of those structured replies, 2 left in and 6 counted out (rewords);
  D589's export is of that run, its title "of 8 subagents" following
  its Given (rewords; D791); the named type of D545 is a "reviewer"
  (rewords). journal-workflow-continuity: the D489 outline drops the
  subagents' rows from before the /clear and its row 1|0|1 reads 3|0|3
  (narrows); D490's subagents are all 3 still working with no row
  before the /clear, its When and Thens reading 3 (rewords); D603's row
  of a new session id is removed and the outline is a plain scenario at
  the same id, and D604 resumes under the same id "S1", its rows before
  and after under "S1" (narrows; D789); D524's row 3|3|0 is a scenario
  of its own, a finished run relaunched with all 3 replayed, its steps
  the outline's at those values without the step of the 0 that ran
  again (rewords, the interviewer's steps beside the approved Given);
  D616's row 1|0|1 reads 3|0|3 (rewords); D610's scenario of a result
  arriving after the stop was noticed is removed (narrows); the archive
  "archive-2026-11.db" reads "archive/workflow-run-r1.json" and "at
  11:30" reads "later" (rewords). journal-workflows: under load the two
  rows of one instant each carry the sequence number given at capture,
  with no claim that one happened before the other (rewords; D790).
  D551's main-agent search is unchanged, waiting for its recording;
  D760's short refusal is approved in the words built. Bound scenarios
  touched: the archive scenario of D592 and the late-record outline of
  D588, their step patterns changed with the words; the rest were held
  in the suite's register and stay there, retitled where a title
  changed. (D788, D789, D790, D791, 2026-11-21)
- **A move to the background is a copy** — journal-forks "after "Move to
  background and exit" the run stays stopped with its session and
  carries the client's words from the fork's failed notification": its
  link Then reads "recorded as forked from "S1" as a copy, known from its
  transcript, the workflow's notification then adding the client's words
  to the run "r1" that had stopped with "S1"" (direction: rewords, to
  what the client's own transcript shows). Bound scenarios touched: that
  one, bound in the same change with the fork's transcript replayed.
  (D900 reads D862, 2026-11-21)
- **A copy is told where it came from at its first prompt after it was
  linked** — journal-forks "a copy is told in one line where it came
  from…" and "a /fork while a workflow runs records the copy…": the Then
  on the line the copy is told reads "the context the hook emits at the
  session "S2"'s first prompt at or after the event that linked it carries one
  line saying the session was forked from "S1"…" (for the /fork, "…and
  that the open run "r1" stays with the session "S1""); "a copy's turn…"
  and "a copy that <ending>…" have their Given read "the session "S2"
  recorded as forked from "S1" as a copy from its first event on"; one
  outline is added, "a copy linked after its start is told where it came
  from once, at its first prompt at or after the event that linked it, <told>"
  (direction: rewords to field truth: at a /fork or --fork-session copy's
  start its transcript does not yet name its original). Bound scenarios
  touched: those four, bound in the same change, the /fork one from
  terminal-fork-copy-takes-a-turn-then-stopped. (D907, 2026-11-21)
- **The read list of 2026-11-21, answered as its review recommended** —
  the twenty items of `docs/review/beta5-read-list-3.md` (D801, D803,
  D804). journal-workflow-continuity: the D489 outline's lane holds each
  working subagent's start from before the /clear and its calls and its
  stop from after it, and the packet names the run "still open"
  (rewords, the review's wording; D805); its two rows stay, 3|0|3 bound
  from step A of terminal-clear-stop-restart (2.1.327) and 3|1|2 from
  terminal-clear-with-subagents-running (2.1.330) (D807); the two
  /clears scenario has "s1" finished before the first, "s2" and "s3"
  writing nothing in "S2" and finishing in "S3", each lane registered in
  "S1" holding its rows from the sessions it wrote in (rewords, the
  review's wording for the lanes; D805); D490 is unchanged (D807); the
  D519 exit outline loses its row 1|0|1 and is a plain scenario at
  3|1|2, its working subagents each inside a call that has not returned
  and holding no tool call row (narrows; D806); the D528 kill outline is
  unchanged, its row 3|1|2 bound from the exit recording cut before its
  end event (D807). journal-workflow-briefs: the D530 chain outline is a
  plain scenario at depth 2 (narrows; D808); the scenario of two workers
  that outlived the result is two scenarios of one worker each, one
  finishing and one noticed gone (rewords; D808); D531's registration
  finds the declared parent "unchanged, as the ticket declared it"
  (rewords; D809). Unchanged and held: D499, D500, D549's outline and
  D507's two scenarios, waiting for the recordings 2b, 1g and 1h (D811);
  D549's 64 reviewers sent back once, its question deferred (D810).
  Bound scenarios touched: D531's outline, its step pattern changed with
  the words; the rest were held in the suite's register, and the ones
  this change binds leave it. (D803 to D811, 2026-11-21)
- **The read list of 2026-11-21, answered** — the proposals of
  `docs/review/beta5-read-list-2.md`, answered as its adversarial review
  recommended, B3 answered no (D830). journal-legs: the two outage
  scenarios of a leg read as the build records them, a plain subagent
  registered at its start's time with no first-moment row and one gap
  row saying its role's brief was not handed to it, the stop's scenario
  of a subagent whose role has a brief, its summary after that gap
  (rewords; D792); a new scenario, a named type with no brief recorded
  late with no gap (adds; D792). journal-workflows: the D509 outline's
  Thens, a row for the call in each subagent's lane and two in "a1"'s,
  each with its own call id (rewords; D751); a new scenario, a file of
  id-less notes imported twice lands once over a guessed writer's note
  (adds; D796). journal-workflow-reading: the D556 outline and D554's
  scenario count the lanes of this session's chain in the build's words,
  the list reaching the whole store, and D590's and D646's "349 lanes"
  read the same way (rewords; D798); D545's default subagent is in a run
  of 3, its word "echo" and its plan "plan: echo each step" (rewords;
  D833); D551's trail-only match is in a run of 3, its word "second2"
  (rewords; D834). The field check's three scenarios of a finding that
  clears, a tie and the sign that never clears (C1 to C3) are ruled
  (D831, D832) and wait to be placed in journal-workflow-continuity,
  which this round did not hold. Bound by this round: the three
  journal-legs outage scenarios, through a real lock and the shipped
  drain; D551's run of 3; the D556 outline's rows 0|0 and 3|3 keep their
  binding under the new words. (D830 to D834, 2026-11-21)
- **The field check's three scenarios placed** — read list 2's C1 to C3
  (`docs/review/beta5-read-list-2.md`), as ruled: in
  journal-workflow-continuity after the scenarios of D570, tagged D570,
  in the list's words: a finding clears once its signal is seen working
  again and the doctor says when it was last seen broken and when it was
  seen working; a finding seen broken and working at the same moment does
  not clear; the sign that a message held more than one task notification
  never clears (adds). Bound scenarios touched: none; the three are new
  and bound. (D831, D832, 2026-11-21)
- **A briefed reviewer's registration read at its stop** —
  journal-workflow-briefs "a briefed subagent of a workflow is registered
  in both the workflow's run and its brief's run": the When "the
  workflow's 3 subagents are registered" reads "the workflow's 3 subagents
  have stopped" (rewords; D812 amends D499): a named type started while
  its session's workflow is open is placed in the run at its stop (D669,
  D671). Bound scenarios touched: none; it was held and is now bound.
  (D812, 2026-11-21)
- **A subagent's note is never left out of its own lane** —
  journal-workflows, read-list item B3 answered no and the build fixed
  (D802 amends D796): the D511 outline's repeat is made once "a1" is
  confirmed as the first note's writer and its title reads "leave a row
  in each lane"; each lane holds a row, a search finds a hit for each,
  and "a1"'s lane holds its first row and its repeat's, marked as a twin
  of the first and naming it, the repeat being written while the store
  could only guess the writer (rewords; D802, D835); D537's repeat is the
  main agent's, made once its subagents have stopped and its first note
  is confirmed (rewords). D512's scenario stands as written and binds
  from workflow-identical-notes in its recorded order, as does the
  import scenario of D796's third edge, its file holding a control note
  that must land once. (D802, D835, D836, 2026-11-21)
- **A search's reply names where else to look, and counts nothing** —
  five bound scenarios, changed where the owner's ruling of 2026-12-26
  ended their sentence (D1925 amends D834). journal-workflow-reading "a
  match held only in a subagent's trail does not come back as a bare empty
  result": "says 1 more match lies in the lane" reads "names the lane ...
  and says that its best entry holds 1 of the 1 word" (rewords); "the
  breadcrumbs and the count line go to a session's own agent and to no
  subagent" and "a search whose caller cannot be told is answered as the
  session's own agent's": every search of them carries one word more, held
  by "agent-a17" and by no hit, since a trail that only repeats the words
  the page holds is no longer named (rewords). journal-orchestration "a
  subagent's compaction summary is found in the subagent's own lane, not
  in its session's" and "a worker's own compaction summary is found in the
  worker's lane, not in the lane of the session that started it": the
  reply "counts it" reads "names that lane as holding more of them than
  any hit" (rewords; D1928 amends D1913). Four scenarios are new.
  (D1925, D1926, D1927, D1928, 2026-12-26)

---

## History of this file

The charter fence was consolidated with the migration-backup fence on
2026-08-25, both transplanted verbatim, when the corpus moved to
`features/`. The backup fence recorded an interview of 2026-08-06
(ratified at the visionary cold-read the same day with three
corrections, the third overruling the pass on prune), and amendments on
2026-08-10 (the success-verdict orphan), 2026-08-11 (the second-pass
review, "fix all eleven"), 2026-08-12 (two deferrals pulled into the
first release at the charter cold-read), 2026-08-14 (the exit-status and
advice contracts bound), and 2026-08-15 (user backups and the listing
cells). Every ruled behavior those amendments recorded is now a docket
entry (D60 to D89) with the scenarios that bind it in
`features/design/`; only the declined, deferred, and assumed items stay
on the fence. The release-engineering deferral of 2026-07-27 was
discharged on 2026-08-24, overtaken by events (D46, D100).
The beta.3 subagent interview (2026-10-29 to 2026-10-31, D279 to D323)
added one Declined entry, one Named assumption, two Out-of-reach
entries, thirty-nine Roads not taken (two of them the beta.2.1
hotfix's, D286 and D287; two moved from Out of reach at the post-draft
pass, D293 and the harness's parts), one Sanctioned change, and amended
the compaction entry in place for the idle-compaction key (D290, D304),
written 2026-10-31.
The beta.5 workflow interview (2026-11-15 to 2026-11-18, D479 to D618)
added five Declined entries, seven Deferred, two Named assumptions,
thirty-six Roads not taken and one Sanctioned change; it ended two
Deferred entries and one Out-of-reach entry that its rulings took up
(D511, D519, D535), and deferred five again in place, three Deferred
and two Out of reach (D596, D618), written
2026-11-18.
The build of `beta.5` (2026-11-19, D664 to D691) added one Declined
entry, contract rows at sizes no recording holds (D665), and one Named
assumption, the two signals that place a workflow's subagent (D670).
The owner's rulings of 2026-11-20 (D730 to D787) added four Sanctioned
changes: the eight outlines of one row made plain scenarios, the close
asked from the command line, the packet's clip and a reachable number of
subagents, and every subagent's start and stop waiting out an outage.
The owner's approval of the read list on 2026-11-21 (D788 to D791) added
one Sanctioned change, its sixteen rewordings in one entry.
The owner's acceptance of item 3.18 of the debt list on 2026-11-28
(D1240 to D1243) added one Named assumption, the order of a call and its
PreToolUse hook and who a hook names (D1242), and widened the client's
call id entry in place to its second reader and its watch (D1243).
The debt rounds' rulings of 2026-11-28 left the fence two entries to
cite: the owner's drop of five extreme-size scenarios of the reading
feature (D1330, a Declined entry) and his keeping the scenario of
sixty-four reviewers held (D1333, in the Deferred entry D810 opened); and
D1230's declined dense search, ruled on 2026-11-27, is now an entry of
its own beside the Pure-dense retrieval entry it restates.
The owner's narrowing of 2026-11-29 (D1580, D1581) ended the Deferred
entry of a run whose session vanished unregistered, moved it to the
Roads not taken and added one Declined entry in its place, the
server's notice at its exit named there as open for beta.6; the second
gate's fence of a subagent sent back to hand back (D1583) added one
Deferred entry.
The build of beta.6 (2026-12-03, D1765) ended that Deferred entry, taken
up from the 2.1.335 recordings, and moved it to the roads not taken.
The owner's ruling of 2026-12-24 on Windows session identity (D1810 to
D1815) ended the Deferred entry of D598, moved it to the roads not taken,
and reworded the Declined entry of the server's notice at its exit.
