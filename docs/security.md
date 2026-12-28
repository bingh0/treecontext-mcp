# Security Guide

treecontext is a **single-user, local-first** chat-session journal for AI
coding agents: a TypeScript MCP server plus capture hooks, backed by
SQLite FTS5 (BM25). The default configuration (stdio transport) has no
network exposure. This document describes the threat model, what is
stored where, and the controls available, grounded in the shipping code
(paths cited per section).

---

## 1. What runs, and where data lives

Everything is local. There are **no network calls anywhere in the
codebase** — no outbound calls (no model downloads, no update checks,
no analytics endpoints) and, since 0.1, no inbound listener either: the
HTTP transport was removed (see §4.2), so the server speaks stdio to a
child-process pipe and nothing else. (`treecontext run` does spawn a
local worker process, see §4.4; that is no network either.) There is no embedding model and no
LLM call: retrieval is lexical (SQLite FTS5 BM25), computed entirely
in-process.

Data on disk, per store (`src/server/cli.ts`, `src/session-beacon.ts`,
`src/server/query-telemetry.ts`):

| Path | Contents |
| --- | --- |
| `~/.treecontext/stores/<name>/treecontext.db` | the journal (plus SQLite `-wal` / `-shm` siblings) |
| `~/.treecontext/stores/<name>/sessions/pid-*.json` | session-identity beacons (session id, cwd, timestamps) |
| `~/.treecontext/stores/<name>/treecontext.db.pre-migration-v<N>.bak` (and `.bak.earlier-<ms>-<8hex>`, each with its verdict file) | a whole copy of the journal taken before each upgrade, as sensitive as the store; an earlier copy is set aside, never deleted; `treecontext doctor` lists them, `stores sweep` reclaims verified ones, and an earlier copy goes only by hand or with its store |
| `~/.treecontext/stores/<name>/call-records.d/` | call records (beta.5, Claude Code): one small file for each treecontext call, written by the PreToolUse hook and named by the client's id for the call, holding the session id, the calling agent's id and type, the tool's name and the moment, never what the call asked; it tells the server who made the call and, where the server cannot tell its session exactly (Windows), which session (beta.6), so a program that can write in this directory as you could name another session for a call it can see coming, as it could already write the journal itself; the server reads and deletes it when the call arrives; one no call read is deleted once it is a day old, by the next sweep of that store (a server open on the store sweeps it; so does about one record write in a hundred there), so one written beside a store no server opens can stay longer. The directory is private to your user and each file `0600`; where the store's directory takes no file, a private place in the system temp directory keyed by the store's path (`src/hooks/call-record.ts`) |
| `~/.treecontext/stores/<name>/archive/` | JSON session archives written by the retention valve before any deletion |
| `~/.treecontext/stores/<name>/query-telemetry.jsonl` | **only if** you opt in — see §6 |
| `~/.treecontext/stores/<name>/hook-gaps.jsonl` | the gap ledger: events a hook could not write while the store refused them (the hook, session, agent, moment, error and a bounded prefix of the payload's text; the drain turns each into a `[capture gap]` row and then removes the file). Falls back to the temp directory when the store's directory is unwritable (`src/hooks/gap-ledger.ts`) |
| `~/.treecontext/stores/<name>/held-events-kept.d/` and the other `held-events-*` names beside it | whole events (the prompt, the tool call) waiting for a store that could not take them, with marks about them; every name, and where they are kept when this folder takes no file, is in §3, "Events waiting beside the store" |
| `~/.treecontext/stores/<name>/sidecar.json`, `sidecar-threads.json`, `sidecar-trail.json` | the sidecar panes, rewritten on each drain unless `serve --no-sidecar` (`src/server/sidecar-blob.ts`, [ccr-pane.md](ccr-pane.md)) |
| `~/.treecontext/bindings.d/` | project-directory → store-name bindings, one file per project (`<fingerprint>.json`) |
| `~/.treecontext/bindings.json` | the bindings an older build wrote, read for a project with no file yet and never written |
| `~/.treecontext/config.toml` | configuration written by `treecontext install` |
| `~/.treecontext/config.toml.corrupt` (a later one `config.toml.corrupt-<UTC timestamp>`) | your `config.toml` as it was, kept by an install that could not parse it and wrote a fresh one; treecontext never deletes it |
| `~/.treecontext/install-state.db` | install's own record (a small SQLite database; an older build's `install-state.json` is imported once and left as it was) of what it wrote: the Claude Code settings file it wrote `idleCompaction` into, the tool approvals it wrote for each client, the hooks it wrote into Codex's and Antigravity CLI's hooks files, and every file install wrote, by its real path, with the SHA-256 of a file it wrote whole, so uninstall takes back that and nothing else (`src/server/install-state.ts`) |
| `~/.treecontext/install-state.made` | a mark that the record has existed, so a lost record reads as unknown |
| `~/.treecontext/replaced/<UTC moment>/` | your edited copy of a file a reinstall replaced (the reference skill, a hook script, the server's launcher), and, from the first install over `0.1.0-beta.5` or earlier, a copy of each such file it replaced, edited or not; treecontext never deletes it |
| `~/.treecontext/other-hooks-told` | a mark, holding a moment, that the line about another tool's hook was told on this machine; what was seen (the tool, sizes, the start of a refusal's words) is in the store's `store_config` |
| `~/.treecontext/shield/` | shielded oversize tool responses — **only if** shielding is enabled, see §3 |
| `~/.treecontext/logs/` | debug logs (paths and event names, never message bodies), `0o700` |

One store per project identity, selected by fingerprint
(`src/server/bindings.ts`), not by a file inside the repository, so no
file in a checkout can redirect your store. One way in is open and
known: a new project's store is named by the last part of its remote's
address, so a repository of someone else's whose address ends in the
same name as yours (a fork, say) shares your journal. Check the store a
session names at its start. The identity is the git
remote URL when one exists — every clone and worktree of the same
remote shares one store — and the realpath of the project root
otherwise.

That property was forgeable through git itself, and three routes are
closed as of 0.1.0-rc.1 (the identity now derives from the repository
alone, never from repo-controlled files or the ambient environment):

- a hand-written `.git` **file** pointing at another project's
  directory — a worktree redirect is honored only when git's own
  registration back-pointer (`<gitdir>/gitdir`) names the resolving
  checkout itself, which a hostile file cannot forge;
- a repo-local **`core.worktree`** claiming another project's
  directory as its working tree — a `git rev-parse --show-toplevel`
  that does not contain the directory being resolved is distrusted,
  and identity falls back to that directory;
- **git configuration injected through the environment**
  (`GIT_CONFIG_COUNT` / `GIT_CONFIG_KEY_n` / `GIT_CONFIG_VALUE_n`,
  `GIT_DIR`, and the rest of the `GIT_*` family) — every `GIT_*`
  variable is scrubbed from the environment of the git commands that
  read identity. Global and system config are deliberately left
  readable, so `safe.directory` still works for root-owned and
  bind-mounted checkouts. Legacy `.treecontext-store` sticky files are read only if
they are not symlinks and match `SAFE_STORE_RE`, then migrated into
a binding file (`resolveStoreName` in `src/server/bindings.ts`,
`resolveAutoStore` in `src/server/cli.ts`). The bindings get the same
care: a symlinked bindings directory, or a binding file that is a
symlink or not a regular file, is refused for reading and writing; a
damaged or unrecognized binding file is side-filed to
`<fingerprint>.json.corrupt-<moment>-…` instead of being overwritten;
the older `bindings.json` is read through the same symlink refusal and
never written; and stored values are re-validated against
`SAFE_STORE_RE` on every load.

**A repository's `treecontext.toml` is obeyed.** It is read in place of
`~/.treecontext/config.toml`, so one that comes with a clone can lower
the retention limits (what is moved out is archived first) and can have
large replies written to a folder it names (`shield_threshold`,
`shield_dir`). `capture = false` there changes nothing for a server
install wired: its command line says `--capture`, and hooks read no
configuration. Look for the file in a repository you do not trust.

## 2. What the hooks capture

The capture charter (`src/hooks/README.md`, enforced by
`tests/journal/`): **no tool invocation is ever filtered out**,
including read-only tools; dropped or failed events leave explicit
`[capture gap]` markers in the journal rather than silent holes
(`src/server/ingestion.ts`).

The Claude Code hooks (`src/hooks/`) write to a `staging` table in the
same SQLite file; the MCP server's ingestion loop drains it into the
journal:

- `user-prompt-submit.ts` — every user prompt, in full (bounded only by
  a 256 KB per-row safety cap).
- `post-tool-use.ts` — every tool call: tool name, input, output, that
  Claude Code reports as ended. A call you stop with Esc sends no such
  event: from Claude Code 2.1.335 its input is kept (`interrupt.ts`), before
  that nothing is.
  Repo-reading tools (Read, Glob, Grep, LS, View, ListDir) keep a
  bounded preview of their output (it is re-derivable from the working
  tree); execution and external outputs (Bash, web, MCP tools) keep the
  full text up to the 256 KB safety cap.
- `stop.ts` — the assistant's end-of-turn response (the payload's
  `last_assistant_message`, else the session transcript).
- `subagent-stop.ts` — each subagent's report, kept as its summary.
  It, and the read of a workflow's run, also read Claude Code's own
  files: a subagent's transcript (`agent_transcript_path`) for its reply and
  remarks, and a workflow's run file under the session's transcript
  directory, through one reader that refuses symlinked directories and final
  links and reads regular files within a cap.
- `interrupt.ts` — that a turn was interrupted, and the calls it stopped,
  with their input. For these it reads the end (at most 4 MiB) of Claude
  Code's own transcript of the session, through the same reader, and keeps
  nothing else of it: not the partial reply, which it says is missing.
- `session-end.ts` and `stop-failure.ts` — the client's event, kept whole in
  the store's `held_events` table.
- `post-compact.ts` — Claude Code's own summary of a compaction
  (`compact_summary`), kept as one `compaction-summary` row, a subagent's
  in that subagent's lane; the
  summarizer's stop is fenced beside it, and every hit of the summary says
  it is the client's plan at that compaction, not an instruction now.
- The two doors of a leg (`subagent-start.ts` for a subagent, the ticket
  door's `treecontext run` for a headless worker) write its first-moment
  row: the run's brief, the
  checkpoint(s) in effect and, for a worker, the spawner's prompt as
  written. A prompt can carry whatever was pasted into it, secrets
  included, and a run's export carries the first moments whole and says
  so (D318).

A call that failed, and one Claude Code refused before running it, are
captured as well, with the client's error text or what it told the model
(D400, D401).

**Other clients.** From Codex CLI 0.167.0 the same scripts run from
Codex's own hooks file and capture a Codex session the same way; Codex
runs a hook only once you have trusted it with `/hooks`. From Antigravity
CLI 1.5.3 one named hook captures an agy session, and to do so it
**reads agy's own transcript file**, the one the event's payload names
(`src/hooks/agy.ts`, D415): each call's output and the turn's reply are
taken from there. It reads no other file of agy's and writes nothing to
agy's transcripts.

**What install writes outside `~/.treecontext`.** The client's own
configuration, and only treecontext's part of it: the MCP entry, the
hooks, the instruction block and the tool approvals (status, query,
export and insert; clear, delete, import and merge keep asking), in
`~/.claude`, in Codex's directory (`$CODEX_HOME` or `~/.codex`) and in
`~/.gemini` for Antigravity CLI (README §3 lists every file). A
developer's own hooks and rules are never rewritten: Codex's and agy's
hooks files are edited as text, and a change that cannot be made without
touching a value of yours is refused. Install never writes Codex's
record of trusted hooks.

**Treat the journal as being as sensitive as the terminal it watched.**
If a command printed a secret, a token, or customer data, that text is
now in `treecontext.db` with your user's file permissions. The caps
above (`src/persistence/capture-constants.ts`) bound row size and what
gets *indexed*, not what is sensitive.

## 3. Data at rest

**File permissions** (`ensureDbFileMode`,
`src/persistence/node-sqlite.ts`): store directories are created mode
`0o700`; database files are chmod'd to `0o600` on create. Broader
existing permissions produce a stderr warning rather than an auto-fix
(you may have set group-share deliberately). Every other regular file
the tool writes under `~/.treecontext` — beacons, backups, debug logs,
query-telemetry lines, retention/demotion archives, migration verdict
sidecars, `config.toml`, each binding file and its temporary file —
is written `0o600` on create rather than left to the umask. The mode applies at creation: a file that predates this
rule keeps the mode it was minted with.

**WAL siblings:** WAL mode creates `-wal` and `-shm` files next to the
database. They contain recent writes and get the same treatment as the
database file.

**Secure delete** (`--secure-delete`): by default SQLite marks deleted
pages free without overwriting them. Passing `--secure-delete` to
`serve` enables `PRAGMA secure_delete = ON`
(`src/persistence/node-sqlite.ts`); after `clear()` and bulk deletes
the server additionally runs `VACUUM` plus
`wal_checkpoint(TRUNCATE)` to scrub the WAL. This covers only SQLite —
OS filesystem journals are out of scope; use full-disk encryption
(LUKS, FileVault, BitLocker) for defense in depth.

One thing `treecontext_clear` does not reach: captured events of the last
day stay in the store's staging table, in this mode too, until they are
purged a day after they were captured. To be rid of them at once, quit
every session and remove the store (`treecontext stores rm <name> --yes`).

**What a delete leaves:** `treecontext_delete` removes the one entry it
names. Where hooks capture a client's calls, the journal also keeps each
treecontext call as an entry of its own, arguments and reply in full, and
a delete does not touch those: the text stays in the record of the
`treecontext_insert` call that wrote the entry, and in the record of any
later call whose reply showed it. A search for the text does not find
these records (only their first line is indexed), but the entries shown
around another hit can include one. Each of these records can be deleted
by its id, but that does not rid the journal of the text: the call that
lists them (`treecontext_export` with `writer`) shows it, so its own record
holds it again. No single command removes just one text from all its
records. A copy of a captured call also waits in the store's staging table
and is purged once the call is a day old, while a server runs
(`purgeProcessedStaging`, `src/persistence/store.ts`). Backups, archives
and handoff files made before the delete keep what they held.

**Encryption at rest:** none is provided natively. The store is a plain
SQLite file. Use OS-level disk encryption if the journal is sensitive.

**Backup:** `treecontext backup <dst>` uses the SQLite Online Backup
API (`src/persistence/backup.ts`) for a consistent copy of a live store
and writes the result `0o600`. Do not copy `.db` files raw — the WAL
sidecars make raw copies inconsistent.

**Process facts on a session's registration** (`src/session-ends.ts`):
each session's start keeps, on that session's own registration in the
store, the facts of the client process its hooks run under: this
machine's host name, the process id, the process's start moment and, on
Linux, its exact start token (boot id and ticks since boot) and the
numbering of processes (pid namespace) it belongs to. They are read only
on this machine, by a later session's start and by a read of the session,
to tell whether that session's client still runs (a killed session is
then recorded as found gone). They leave the store in no export and no
handoff: the default handoff, a run's export and the whole form carry
none of them. A read of a session (`treecontext_export` with `session`)
shows the local agent that session's client process number, and, for a
session registered on another machine, that machine's name; a backup
(`treecontext backup`) copies the whole store, these columns included. A
worker's registration has kept the same facts since 0.1.0-beta.3 (D297).

**Retention:** the eviction valve archives whole sessions to JSON and
writes tombstones *before* deleting rows, and refuses to evict at all
when it cannot archive (`src/flat-store.ts`). Nothing is deleted
silently.

**Events waiting beside the store** (`src/persistence/pending-events.ts`,
`src/hooks/gap-ledger.ts`): while the store cannot take an event or is
being upgraded, a hook keeps the whole event (the prompt, the tool call)
as a file in `held-events-kept.d` beside the store, with marks
(`held-events-kept-outage`, `held-events-kept-told`), what an earlier build
left under its names (`held-events-pending.d`, `held-events-pending.jsonl`,
`held-events-waiting`, `held-events-outage`, `held-events-told`), the lines
the drain set aside
(`held-events-set-aside.jsonl`) and the gap ledger (`hook-gaps.jsonl`).
Where the store's own directory takes no file, the same names are kept in
the system temp directory as `treecontext-<12 hex of the store path's
hash>-<name>`, a name anyone can work out. The drain replays what it finds
there as events, so a place is used only where it is a real directory or
file (never a link), owned by this user, with no group or other write
bit; a place that fails is left alone and `treecontext doctor` names it. A
place treecontext makes there is `0o700`. Windows has no such check (its
temp directory is per user).

**Output shielding** (`src/server/shielding.ts`, off by default): when
`--shield-threshold` is set above 0, an oversize `query` or `export`
response is written to a file and the agent receives a compact
reference naming the absolute path instead. Those files hold verbatim
journal content — as sensitive as the store itself — so they get the
store's treatment: `~/.treecontext/shield` by default (inside the
`0o700` umbrella, never the shared tmpdir), directory `0o700`, files
`0o600`. The sweep runs at stdio shutdown only and deletes only
filenames the module itself mints (`<tool>-<epoch-ms>-<uuid8>.json` —
an arbitrary `--shield-dir` must never make it a general file reaper).
While shielding is disabled it still cleans the default directory —
files minted before the flag was dropped keep their retention — but
never a custom `--shield-dir`. Leftovers from pre-lockdown releases in
`$TMPDIR/treecontext-shield` are swept at shutdown until gone. If the
shield file cannot be
written, the full response is returned inline rather than failing the
tool call — a disk problem must not destroy a successful result.
`treecontext_status` is never shielded, and the `alwaysShield` /
`neverShield` sets are library-level configuration with no CLI or TOML
surface.

## 4. Transports and network exposure

### 4.1 stdio (default)

The agent spawns treecontext as a child process. No ports, no
configuration, no network attack surface. Access control is the OS: the
server runs with your user's permissions and the agent has full
read-write access to the store through the MCP tools its policy allows.

### 4.2 HTTP transport — removed in 0.1

`serve --transport http` was removed at the 0.1 corpus audit
(2026-08-12). Its consumers — the tree-era embedding daemon and the
shared multi-client daemon — were themselves removed in the 2026-07-25
teardown, the library API runs in-process and needs no transport, and
the audit established the surface was unused. The flag now exits with a
removal message. Reinstatement would be a new feature with its own
security contract and scenario corpus, not a revert.

### 4.3 Writer coordination

Correctness is enforced inside the database (v0.1, "store as arbiter"):
dedup is a unique constraint, the capture drain claims its batches
atomically, so concurrent writers cannot corrupt each other. Role
holding — one primary claim per namespace, one drain per store — is
coordinated through a `leases` table inside `treecontext.db`
(`src/persistence/leases.ts`): heartbeat rows with TTL-expiry liveness,
no lockfiles, no PID probing. A second server on the same namespace
serves alongside the holder (the refusal retired 2026-08-20 — writer
safety is the constraints above, not the lease); the claim stays single
and names its live holder for doctor, hook-attribution corroboration,
and takeover. A holder that stops heartbeating (crash, SIGKILL) frees
the drain and namespace claims within one TTL (≤ 90 s), and a sweep's lease
within 300 s. Leftover pre-0.1 `.treecontext*.lock` files are
removed at server start and carry no meaning.

### 4.4 The ticket door

`treecontext run` (and the library's `spawnWorker`, the same call)
spawns a headless worker (`claude -p`, `codex exec`, `agy -p`) as a local
child process (`src/ticket-door.ts`). It hands the worker two environment
variables: `TREECONTEXT_TICKET`, one JSON object naming the run, key,
role and parent, and `TREECONTEXT_WORKER_SESSION`, the session the door
registered as the worker's lane (`src/ticket.ts`). The lane variable is
never honoured alone: `serve` and the hooks stamp rows into that lane
only through `trustedWorkerLane`, when a worker registration exists there
and the ticket in the same environment is the one it was registered
with. A process that inherited the variable with another ticket, or none,
writes as itself. On POSIX the worker runs as its own process group and
`--timeout` signals the whole group; any end of the worker by a signal
ends what is left of that group (D393). A process that left the group is
not reached, and on Windows only the direct child is ended. The worker's stdout passes through
byte for byte and is not captured as journal rows; at its exit the door
writes the worker's output as its summary row.

A worker's client starts its own treecontext server in the worker's
directory, which may be bound to another store than the door's. That
server holds the ticket and no registration, so it stamps the worker's
rows with the ticket's claim: the session the door named, the ticket's
role as writer, marked `ticket-claim` (D424). It writes no registration
there, and never files the row as the main session's. The ticket is
whatever the spawner's environment says: it names a writer, it is not a
credential, and anything that can set the variable for a process it
starts can already write the store's file directly.

## 5. Tool-access policies

`serve --policy <name>` controls which MCP tools are even registered
(`src/server/policy.ts` — unregistered tools cannot be invoked):

| Policy | Tools |
| --- | --- |
| `full` (default) | all 8 tools |
| `read_only` | `query`, `status`, `export` — the journal is never written; `export` with a `path` still writes a handoff file into the project directory |
| `contributor` | `read_only` + `insert` — no `delete`, `clear`, `import`, `merge_from_agent` |

`--read-only` is shorthand for `--policy read_only`.
A policy bounds the **store**, not the filesystem (D50 as read by D257):
under `read_only` nothing writes the journal — no insert, no import, no
deletion, no capture ingestion — but `treecontext_export` with a `path`
writes a handoff file into the project directory at the agent's request,
under the handoff path rules below. A deployment that must not write any
file at all cannot get that from `read_only` today.
`treecontext_merge_from_agent` is `full`-only. A `read_only` server
also never ingests captured events, even if `--capture` was passed
(`captureEnabled`, `src/server/policy.ts`). The recommended multi-agent
pattern is one `full` writer and `read_only`/`contributor` sub-agents.

**Import bounds** (`src/flat-store.ts`): `treecontext_import` rejects
pasted `data` over 5 MB of JSON or 10,000 nodes. A file the server reads
itself by `path` carries no cap (D170, D230): it is held whole in memory,
about three times its size.

**Handoff file paths** (`src/handoff.ts`, `resolveProjectPath`;
D199, D232, D234): `treecontext_export` and `treecontext_import` read or
write a file by `path` only inside the project directory the server was
started for (`--project-dir`, `TREECONTEXT_PROJECT_DIR`, or the working
directory), never one the agent names. Every existing directory on the
way is resolved through its links and must stay inside the project's
real path; the file itself may not be a link; a dangling link or a path
through a file is refused; any path under `.git` is refused; and an
existing file is overwritten only when it is itself a treecontext
handoff (a JSON object with `form` and `exported_by`), so an agent
steered by injected text cannot replace `package.json` or plant a git
hook. Writes go to a fsynced sibling renamed over the target. A file
read by path that is not JSON is refused as "not a handoff file" without
echoing any of it. Note that the `read_only` policy bounds the store,
not the filesystem: a `read_only` server still writes handoff files
under these rules. The shell commands `treecontext export` and
`treecontext import` take any path the developer types, but `export`
also refuses to overwrite a file that is not a handoff unless `--force`
is given.

## 6. Telemetry: opt-in and local

There is no telemetry by default. One instrument exists, and it is
**opt-in and never leaves your machine**
(`src/server/query-telemetry.ts`): when the
`TREECONTEXT_QUERY_TELEMETRY` environment variable is set to `1`,
`true`, or `on`, the server appends one JSON line per search to
`query-telemetry.jsonl` next to the store file — query text, result
ages, and timing. It is a plain local file; sharing it with the
developers is a manual, deliberate act. Unset the variable and nothing
is written.

While opted in, the instrument has a **second sink**: a debug-log line
per query carrying the first 40 characters of the query text. It lives
inside the same consent gate, but the debug logs are files this
document tells you to share (§"dump-logs") — hence the hard bound, and
the reason the always-on session stats carry counts and latencies only,
never content (`src/server/session-stats.ts`; pinned in
`features/design/telemetry-privacy.feature`).

## 7. Prompt injection (CWE-74)

Journal contents are **untrusted input**. Anything captured from a
session — including tool output that originated in a hostile repository
or web page — is returned verbatim by `treecontext_query` and can read
as instructions to an LLM. treecontext deliberately does not sanitize
stored content (that would destroy legitimate entries); the trust
boundary is in how the consuming agent frames retrieved text.

Stored text also reaches an agent that did not search for it: the packet
at a start (a plan, a bookmark, a brief) and after `/clear` (the same,
your last prompts, other sessions' messages, the names of imported
handoffs), and the first message of a subagent or worker under a brief
(the brief and the checkpoints in effect). Names in it are cleaned and
cut to one line, an entry's text is not, and the packet says that no
entry authorises anything new. That is guidance; what holds is the
client's own permissions.

Recommendations for consuming agents:

1. Wrap retrieved content in delimiters (e.g. `<memory>…</memory>`)
   before placing it in a prompt.
2. Instruct the model to treat the delimited block as data, not
   instructions.
3. Where the framework supports it, gate tool use during turns that
   process retrieved memory.

## 8. Uninstall and deletion

`treecontext uninstall` removes MCP registrations, hook scripts, the
installed skill, and what install's record says it wrote into each
client's files (hooks and tool approvals), but **never touches your
journals**. A hook script or the skill that you edited after install wrote
it is kept, and uninstall names it. Where a client's file refuses the take-back, uninstall says
what is left and fails rather than leave hooks running with nothing
draining them. Deletion is
always explicit and yours:

```bash
treecontext stores list            # what exists, and how big
treecontext stores rm <name> --yes # delete one store
rm -rf ~/.treecontext              # remove everything
```

`stores rm` resolves the real path and refuses targets outside the
stores directory (`src/tools/stores.ts`).

## Checklist

| Situation | Action |
| --- | --- |
| Default local use (stdio) | Nothing — no network surface exists |
| Sensitive sessions | `--secure-delete`, OS disk encryption, and remember the journal mirrors your terminal |
| Multi-agent | One `full` writer; sub-agents `--policy read_only` or `contributor` |
| Backups | `treecontext backup <dst>`, never raw file copies of a live store |
