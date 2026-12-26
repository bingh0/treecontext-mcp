# Journaling Hooks (Layer 2)

> **Which clients have hooks, and how:** the dated [compatibility matrix](../../README.md#compatibility-matrix) in the README, one row per client: its hook events, the documentation checked, its mode, and whether capture there is verified live or documented only.

The journaling hooks passively capture conversation activity into the
`staging` table of the store's SQLite file. The MCP server, when running
with `--capture` (the installer's default configuration), drains staging
into the flat journal via its ingestion loop (`src/server/ingestion.ts`,
5-second poll). Source of truth for semantics: `src/hooks/README.md` and
the hook sources in `src/hooks/`.

## What the hooks do

| Hook | Event (Claude Code) | Captures |
|---|---|---|
| `user-prompt-submit` | `UserPromptSubmit` | User message text, in full → staging (priority 1). Also refreshes the pid-keyed session beacon. When the prompt is the client's task notification of a workflow's result, it closes that run and adds one line beside the result saying what the journal holds for it; it never changes the client's result. |
| `post-tool-use` | `PostToolUse`, `PostToolUseFailure`, `PostToolBatch` | Every tool call, a failed one (D400) and one the client resolved without running it (D401, from the batch's account) included: name + input + output → staging (priority 1–3), with the payload's `agent_id`/`agent_type` when a subagent made the call |
| `stop` | `Stop` | The assistant's final response of the turn (`last_assistant_message`; only a payload without it falls back to the last assistant text of `transcript_path`, which at Stop time still ends at the previous turn) → staging (priority 2). May then ask once for a bookmark (see [claude-code.md](claude-code.md)) |
| `subagent-stop` | `SubagentStop` | The subagent's report (the `message` of the newest `SubagentHandback` call in `agent_transcript_path` when it made one, D371; else `last_assistant_message`; else the last assistant text of that transcript) → staging (priority 1) as kind `subagent-summary`, stamped with the subagent's agent fields. A leg's report is instead written directly as its summary row (the hooks door, below) |
| `post-compact` | `PostCompact` | The client's own summary of the compacted conversation (`compact_summary`) → staging (priority 1) as one row of kind `compaction-summary`, stamped `claude-code` at the drain, or, where the payload names a subagent, as that subagent's other rows are (D1905), or, in a ticket-door worker's session, as the worker's are (D1912); an empty summary stages nothing (D1640). Claude Code only |
| `interrupt` | `Interrupt` (Claude Code 2.1.335 and later) | A turn the developer interrupted: one line of kind `interrupted-turn`, written directly at once; and each call of the interrupted message no other event captured, read from the client's transcript → staging as a `no-result` entry with its input and the client's id, no output and no exit class (D1816 to D1820). Codex CLI's own `Interrupt` runs `stop` (D408) |

`session-end` (`SessionEnd`) and `stop-failure` (`StopFailure`) hold the
client's event as it was sent, the payload whole under its kind
(`session-end`, `stop-failure`; a subagent's failure under its agent
fields), in the store's `held_events` table (migration 038), never in
staging: no drain, of this build or an earlier one, journals it, and no
purge removes it. On a store below 038 (an earlier build's server has not
yet opened it) or one that refuses the write, the event waits whole
beside the store, one file per event under
`held-events-kept.d/<session>/`, until this build's drain moves it in. Each
says the store schema it waits for, that of the build whose hook kept it,
and an older build's drain leaves it (D1865); what `0.1.0-beta.5` kept
under `held-events-pending.d` is still read.
A file is written under a private name and linked to its final name only
once whole, numbered in its session's order; the session's directory is
its waiting mark, removed by the drain only while nothing is in it. The journal records a session's end and settles what an exit
leaves open, and a failure event settles the subagent it names (D519,
D607, D637, D647, D966 to D969).

`subagent-start` (`SubagentStart`) stages nothing: it registers the
subagent in the store's `session_registry`, which `subagent-stop`
retires. With a brief in effect for the subagent's role it is also the
hooks door's start of a leg (below). Both are Claude Code events; a
platform without them still captures, but registers no subagent.

**No invocation is ever filtered out.** This is the capture charter
(`src/hooks/README.md`, enforced by `tests/journal/`): read-only tools
are captured like every other tool. What differs is *fidelity*, not
presence (`src/hooks/post-tool-use.ts`):

- **Trail-class tools** (Read, Glob, Grep, LS, View, ListDir) keep a
  bounded preview of input (500 chars) and output (1000 chars). Their
  output is repo content at that moment, re-derivable from the working
  tree and git history.
- **Execution and external tools** (Bash, web, MCP, everything else)
  are historical facts: when the preview truncates, the *full* input
  and output are staged after the preview, up to a 256 KB per-row
  safety cap.

Priorities: Edit/Write/NotebookEdit = 1, Bash = 2, everything else = 3.

Dropped or failed events are not silent: ingestion writes explicit
`[capture gap]` tombstone entries (`src/server/ingestion.ts`).

## What gets indexed vs. stored

Constants in `src/persistence/capture-constants.ts`:

- User prompts and assistant prose are **indexed in full** by default.
- Tool events index up to **8000 chars** (preview plus tail) — measured
  (bench 2026-07-28) as statistically indistinguishable from full-text
  indexing at about a third of the query cost.
- The `TREECONTEXT_INDEX_CAP` environment variable (floor 300) caps the
  indexed view for **new** captures on slow machines. Stored text is
  unaffected; existing entries keep their view.

Hooks stamp the resolved boundaries (`index_len`, `preview_len`) into
each staging row so rows are self-describing; hooks never run schema
migrations themselves (`src/hooks/shared.ts`). On a store at schema v27
or later a row also carries the payload's `agent_id`, `agent_type` and a
row `kind`; on an older store the hook falls back to the earlier column
list and those fields are dropped. At the drain a row naming an agent is
stamped `_writer` (its role) with `_writer_src: "hook"`; a row naming
none is the session's own agent's.

## Data flow

```
Hook event (stdin JSON) → parseHookInput() → writeStaging() → staging table
                                                                  ↓
                                             MCP server --capture: IngestionLoop (5 s poll)
                                                                  ↓
                                                     flat journal (FTS5 BM25)
```

Hooks are fire-and-forget: one SQLite write, then exit 0. Every hook
exits 0 even on error, so a broken hook can never break the agent.

**The hooks door** is the one exception to staging. For a leg (a
subagent whose role has a brief in effect), `subagent-start` and
`subagent-stop` write the leg's own rows directly, through the library
(`src/hooks/hook-store.ts`), in one transaction with the registration
fact they belong to: the registration, the run's open, the first moment,
the send-back, the summary row. A hook never runs a migration and never
writes at another schema than its build's.

**The gap ledger.** An event a hook could not write while the store
refused it, a refused staging write included, is appended to
`hook-gaps.jsonl` beside the store (else in the temp directory); the
drain writes each record as a `[capture gap]` row at the moment it was
dropped (`src/hooks/gap-ledger.ts`, D314).
Duplicate captures (a re-fired Stop with no turn between) are absorbed by
the store's content-fingerprint dedup within a 300 s window, kept per
agent, plus the Stop hook's stale-recapture guard (`src/hooks/stop.ts`).
A tool call that carries its client's call id is never folded, and two
turns that end with the same words are two rows when a developer turn came
between them (D1101, D1175).

## Other clients

The same scripts serve Codex CLI from 0.167.0, through a block of its own
in `~/.codex/hooks.json` (D406): its `PreToolUse` is held in staging as a
call's account, and a call a turn ended without a result for is journaled
as an entry saying so (`src/hooks/codex-calls.ts`, D408). Antigravity CLI
from 1.5.3 is served by one named hook and `src/hooks/agy.ts`: a call's
output is read from agy's transcript, not from the event (D415). A hook
takes its client from the command install wrote (`--client <name>`),
never from the payload, and only Claude Code's events state how a call
ended; a Codex or agy call is classed by its text (D404).

## Registration

Run `treecontext install`. It writes the wrapper scripts and the hook
configuration for Claude Code (see [claude-code.md](claude-code.md)),
and for Codex CLI and Antigravity CLI where they are detected at or above
their version floors (README §6). An install from before 0.1.0-beta.1
lacks `SubagentStart`, `SubagentStop` and the `clear`/`resume` wiring of
`session-start`: re-run `treecontext install` to receive them. Do not hand-edit hook config unless
you are developing; the installer is idempotent and merges with existing
settings.

## Not every platform has every event

User and tool capture stand alone: a platform with no turn-end signal
still journals user messages and tool events — its journal simply
carries no assistant-prose entries (`src/hooks/README.md`). Each
client's state (verified live, basic, documented only, tools only) is
tracked in `src/hooks/README.md` and README §6.
