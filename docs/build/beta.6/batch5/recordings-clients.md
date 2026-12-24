# Driven recordings: the import on Codex CLI and Antigravity CLI, and the three clients at their current versions (asked for by the owner 2026-12-24)

One agent drives, one session at a time, with the coordinator's driver (its folder is in your prompt: `drive.py`
and `lib.py` for Claude Code, `codex_drive.py` and `scenarios_codex/` for Codex CLI, `agy_drive.py` and
`scenarios_agy/` for Antigravity CLI, `probe/mcp-tee-proxy.py` to record what a server is sent). Read the two
audits of 2026-12-01 in the notes folder (`audit-codex.md`, `audit-agy.md`) first: they say how each client was
driven in a throw-away folder without touching a real configuration, and what went wrong on the way. Follow
their method. The clients have moved since: Claude Code 2.1.358 (newest recording 2.1.335), Codex CLI 0.179.0
(audited 0.172.0), Antigravity CLI 1.6.4 (audited 1.5.20).

Rules: test folders only, never a real repository as a client's workspace. The cheapest model of each client that
follows the script. One Antigravity run at a time. Never switch to API billing. Change nothing under the real
client or treecontext configuration; where a client honours no home variable, do what the audit did and say so.
Run the branch's build, not the released one: take a copy of the main checkout's `dist/` at the start (the
checkout is rebuilt during the day) and say which commit it was. Commit nothing and copy nothing into the
repository: the coordinator reads every recording for private text first.

## 1. The import, on Codex CLI and on Antigravity CLI (D1714, D1628; recs-turns C7)

In each client: write two notes, export a handoff to a file, then import it three ways: by `path`; by `path` with
`label` and `read_only`; by `data` (the file's text pasted). Record, for every `treecontext_import` call, the
arguments the server received (the tee proxy) and the hook payloads of the call. Report: every argument name each
client sent, any the tool does not declare, whether the server refused a call and with what words, and what the
import's echo looks like in the journal afterwards (the tool line, the stand-in, the file word).

## 2. Antigravity CLI's outer field (D1712, D1719; recs-turns C6b)

Antigravity wraps an MCP call in its own `call_mcp_tool` with three declared fields (`Arguments`, `ServerName`,
`ToolName`). Find out, from the hook payloads and the transcript, whether a fourth top-level field can reach the
hook: (a) list every top-level key of every `call_mcp_tool` the recordings hold, of this run and the audit's;
(b) ask the model, in plain words, to add a field `Note` with a sentence beside the three on an import, and
record what Antigravity does: refuses, drops it, or passes it, and where the sentence then appears (hook payload,
transcript, the journal's echo). Two honest tries, then report what was seen.

## 3. Each client at its current version

- **Codex CLI and Antigravity CLI:** one short core session each through the installed hooks (a prompt, a shell
  command, a file read, a treecontext search and an insert, the end), then the census the repository has for
  that client (`npm run dogfood:census`, for Codex with `--codex <rollout>`; `AGENTS.md` says what each counts):
  every call the client's own record holds against the journal. Report the counts and every call not found.
- **Claude Code 2.1.358:** one driven session with the dump hook on every event the settings accept, covering the
  core path (a prompt, a tool call that succeeds and one that fails, an Agent-tool subagent that hands back, a
  small workflow, a `/clear`, a stop). List the event names seen and, for each event treecontext wires, the
  payload's keys; compare both with `tests/fixtures/claude-code-hooks/events.json` and the 2.1.335 recordings,
  and report only what differs: an event the list does not name, a key gone or renamed, a new key. Then run the
  recording through the census. Read the client's hooks reference as it stands today and say whether its
  lifecycle table still names the same events as `events.json` records.

## The account

Write it to the file your prompt names: per item, what was run, PASS, FAIL or INCONCLUSIVE, the facts with short
payload excerpts (no home path, user name, host or account in anything you quote), each client's version and
model, the folder of each recording, and what the result means: for item 1 and 2, whether anything must be put
to the owner (an argument or field a client adds) or the docket can record "checked, nothing added"; for item 3,
whether anything in capture changed. If something does not work after two honest tries, record what you saw and
move on.
