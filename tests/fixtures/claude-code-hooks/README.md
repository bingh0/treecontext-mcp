# Recorded Claude Code hook events

Each directory is named for the Claude Code version its files were recorded
from. Each `.ndjson` file is one real session, headless (`claude -p`) unless
its section says it was typed at the terminal: every hook event the client
fired, one JSON payload per line, in the order the client fired them, exactly
as the client wrote it to a hook's stdin. A dump hook was registered on every
event name; nothing here was written by hand.

The only edits are substitutions made after recording, so no machine,
account or person is committed: the probe's working directory reads
`/probe/work`, the home directory `/home/dev` (and the account name `dev`
wherever a command printed it), and the one email address the
client's own compaction summary quoted reads `user@example.com`. Free text the
model wrote (a compaction summary, a final message) is read before it is
committed, and `npm run release-scan` is run over it: a path scrub alone
missed that address. The scan reads tracked files only, so it sees a new
recording only once the recording is staged; run it after `git add`.
Session ids, prompt ids, agent ids and tool-call ids are the client's own.

These files are the ground truth for any charter step that says an event is
"as Claude Code sent it" (D402). A binding replays them through the hooks
install wires; it never edits a payload's shape. When a scenario needs a
payload these files do not hold, record a new session; do not write one.

## 2.1.319 (recorded 2026-11-09, Linux)

`serial-failures-and-denials.ndjson` (model: haiku), one call per turn:

| Call | Events the client fired for it |
| --- | --- |
| Bash `echo probe-ok` (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| Bash `ls /nonexistent-probe-dir` (exit 2) | PreToolUse, PostToolUseFailure, PostToolBatch |
| Bash `sh -c "...; exit 7"` (stdout and stderr, exit 7) | PreToolUse, PostToolUseFailure, PostToolBatch |
| Read of a file that does not exist | PreToolUse, PostToolUseFailure, PostToolBatch |
| Read `seed.txt` (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| Edit whose string is not in the file (input rejected) | PostToolBatch only |
| Bash `sleep 20` with a 1.5 s timeout | PreToolUse, PostToolUseFailure, PostToolBatch |
| Write to `/etc` (permission denied, headless) | PreToolUse, PermissionRequest, PostToolBatch |
| WebFetch (permission denied, headless) | PreToolUse, PermissionRequest, PostToolBatch |

`parallel-batch-hook-block-mcp-errors-subagent.ndjson` (model: sonnet):

| Step | What it shows |
| --- | --- |
| One message, three parallel calls (Bash succeeds, Bash exits 2, Edit rejected) plus a ToolSearch | one PostToolBatch lists all four; the rejected Edit has no event of its own |
| Bash blocked by a PreToolUse hook (exit 2) | PreToolUse, then PostToolBatch only |
| MCP tool answering `isError` | PreToolUse, PostToolUseFailure, PostToolBatch |
| MCP tool answering a protocol error | PreToolUse, PostToolUseFailure, PostToolBatch |
| MCP tool succeeding | PreToolUse, PostToolUse, PostToolBatch |
| A foreground subagent: Bash exit 2, Bash succeeds, Write denied, Edit rejected | every event carries the subagent's `agent_id` and `agent_type`, PostToolBatch included |

In this session a second PostToolUse hook slept 3 s on the first parallel
call: the batch's PostToolBatch arrived 3 s later, after it. The settings
also registered an event name the client does not have; the client ignored
it and fired the rest.

`manual-compaction.ndjson` (model: haiku), two runs of one session: a first
run with one Bash call, then `claude -p '/compact' --resume <session>`:

| Step | Events the client fired, in order |
| --- | --- |
| First run | SessionStart (`source` startup), UserPromptSubmit, PreToolUse, PostToolUse, PostToolBatch, Stop, SessionEnd |
| The resumed run compacting | SessionStart (`source` resume), PreCompact (`trigger` manual), SessionStart (`source` compact), PostCompact (carrying `compact_summary`), SessionEnd |

All under the one session id. No UserPromptSubmit and no Stop fired for the
`/compact` run.

`repo-reading-and-long-output.ndjson` (model: haiku), one call per turn:

| Call | What it shows |
| --- | --- |
| Bash `ls -la`, Glob `src/*.ts`, Grep `retentionSweep`, Read `README.md`, Bash `echo building && echo built` | the ordinary repo-reading calls of a working session, each PreToolUse, PostToolUse, PostToolBatch; Glob, Grep and Read hand their result over as an object, not a string (this client has no `LS` tool) |
| Bash `seq 1 30000; exit 3` (fails after 168,894 bytes of output) | PostToolUseFailure's `error` is 10,040 characters: the client keeps the head and the tail of the first 30,000 characters and cuts the middle (`... [20012 characters truncated] ...`); nothing in the payload points to the rest |
| Bash `seq 1 30000` (succeeds, same output) | PostToolUse's `tool_response.stdout` is the first 30,000 characters; `persistedOutputPath` and `persistedOutputSize` name the file under the client's project directory where it kept all 168,894 bytes; PostToolBatch's account of the call is a 2 KB preview naming that file |

So a hook never receives more than 30,000 characters of a shell command's
output from this client, and no more than about 10,000 of a failed one's.

What these sessions do not hold: a developer's interrupt (`is_interrupt`
true), an interactive denial, an auto-mode classifier denial
(`PermissionDenied`), and a compaction the client starts by itself
(`trigger` auto).

## 2.1.321 (recorded 2026-11-09, Linux)

`success-reading-like-trouble.ndjson` (model: haiku), one call per turn,
for D404: calls that succeeded whose output reads like trouble. The run
loaded only the probe's own settings (`--setting-sources project` with the
dump hooks in `--settings`) and only the probe's MCP server
(`--strict-mcp-config`), a stdio server whose one tool, `seen`, succeeds
answering the text `failed call seen`; the tools were allowed with
`--allowedTools`, so no call waited on a permission.

| Call | Events the client fired for it |
| --- | --- |
| Bash `printf "error: 0 found, 0 failed\n"` (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| Bash `echo "warning: deprecated"` (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| ToolSearch for the probe's tool (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| MCP tool `mcp__probe__seen` answering `failed call seen` (succeeds) | PreToolUse, PostToolUse, PostToolBatch |
| Read `traceback.txt`, a file holding a Python traceback (succeeds) | PreToolUse, PostToolUse, PostToolBatch |

Each arrived by `PostToolUse`, never `PostToolUseFailure`, whatever its
output says. The session also fired `MessageDisplay` once, for its final
message (`done`), before `Stop` and `SessionEnd`. The traceback file was
written for the probe; its paths read `/probe/work` like the rest.

## 2.1.327 (recorded 2026-11-18, Linux)

Twelve headless sessions and one terminal session, recorded for the beta.5
workflow cut (D634). Every agent ran on haiku. The terminal session started on
opus (line 1, `SessionStart` with `model` `claude-opus-5-5`) and was switched
to haiku from the model picker before its first prompt (lines 3 to 5: two
`PreModelSwitch`, one `PostModelSwitch` to `claude-haiku-5-5`). Unlike the
earlier sets, these runs loaded the owner's own configuration (user settings,
MCP servers, global instructions), so the treecontext MCP server and its hooks
ran too, each probe into a throwaway store of its own: a session's agent may
call `treecontext_status` before its task, `InstructionsLoaded` names the
user's instruction file, and a `ToolSearch` may name treecontext's tools. The
headless runs were `claude -p --model haiku --permission-mode
bypassPermissions` in a fresh probe directory whose project settings
registered the dump hook on all 33 events of the hooks reference; the dump
hook wrote one file per payload, named for the moment it ran, and each
`.ndjson` here is those files in name order. Payloads that ran concurrently
(several `SubagentStart` in the same millisecond) are in the order their hooks
started.

Sanitized as the earlier sets, plus what these runs added: the probe's
working directory (a scratch directory under the owner's session) and the
terminal kit's directory both read `/probe/work`, and the client's project
directory for it `-probe-work`; the client's configuration directory, which
for the headless runs sat under a session-switching tool's account
directory, reads `/home/dev/.claude`; the home directory reads `/home/dev`
and the account name `dev`, `ls -la` output included; the path of the nested
probe's inner script reads `/probe/work/child.js`. The substitution is the
same string for the same string throughout a recording, so the task output
files (`/tmp/claude-1000/-probe-work/<session>/tasks/...`), the scratchpad
directories and every transcript path still name the session that made them.
Session ids, agent ids, task ids, run ids, tool-call ids and the API request
ids in two error messages are the client's own. An agent's final message
still names the directory it saw before the substitution (`mix`), and every
throwaway store name is kept as the treecontext server reported it.

In `workflow-subagent-endings.ndjson` (lines 34 to 36 and 41 to 43) the
agent asked what the project is about left the probe directory: it listed
the owner's checkout of this repository (`/home/dev/Documents/treecontext-mcp`,
`ls -la`) and read its root `DESIGN.md`. The repository is public and the file
is the tracked one, but the listing shows the checkout's local file names
(untracked ones included) and their times.

`run-files/` is new with this version: the client's own run files for each
recorded workflow, which the hooks never carry and which some rulings read as
extra detail (D523, D527, D533). For each run, `<session>/subagents/workflows/<runId>/journal.jsonl`
(one line per agent started, per result and per failure, with the agent's
`key` and `label`) and `<session>/workflows/<runId>.json` (the run record:
script, status, logs and `workflowProgress`, with each agent's
`promptPreview`), at the paths the client keeps them under its project
directory, sanitized the same way. The agents' own transcripts are left out:
they hold the whole system context of the owner's configuration. The event
list's guard (`recordedEventNames`) counts only `.ndjson` files; no binding
may name a file under `run-files/` as a recorded session (`recordedSession`
reads whatever file it is named); run files are read as files, never replayed
as hook events.

| Recording | What it shows |
| --- | --- |
| `workflow-launch-and-result.ndjson` | A workflow of 2 agents, each ending with a plain final message. The `Workflow` PostToolUse returns `status` `async_launched`, `taskId`, `taskType` `local_workflow`, `runId`, `transcriptDir` and `scriptPath`; one `SubagentStart` and one `SubagentStop` per agent, `agent_type` `workflow-subagent`; `Stop` and `SubagentStop` carry `background_tasks` (the workflow listed `running`) and `session_crons`; the result arrives as a `UserPromptSubmit` whose prompt is a `<task-notification>` naming the task id and the launch's tool-use id; the next `Stop` lists no background task; `SessionEnd` reason `other`. |
| `workflow-subagent-endings.ndjson` | A workflow of 8 agents (args `{"word": "zebra-quartz-71"}`): two structured replies (remark first, and reply only) whose `SubagentStop` has no `last_assistant_message`, the reply being in the agent's own `StructuredOutput` PostToolUse; one refused before its first turn (`StopFailure`, `error` `model_not_found`, carrying `agent_id`, `agent_type` and `last_assistant_message`, and no `SubagentStop`); one of the custom type `limited` (`maxTurns: 1`) with `agent_type` `limited`, which makes 1 call and sends no stop and no failure; one whose prompt is built from the args (its prompt is in no hook event, only in the run record's `promptPreview`); three told a neutral task, one of which writes in its final message that the tool output held MCP instructions it ignored. The notification's `<result>` has `null` for the refused agent and `""` for the turn-limited one, and a `<failures>` line. |
| `workflow-structured-reply-fails-validation.ndjson` | A structured reply that fails its schema after one call, at the client's retry cap of 1: a `PostToolUseFailure` on `StructuredOutput` with the agent's id and the validation error, then a `SubagentStop` with no `last_assistant_message`; result `null`. |
| `workflow-stall-restarts.ndjson` | 10 agents with short stall windows: every restart of a stalled attempt is a new `agent_id` with its own `SubagentStart`; a stalled attempt sends no `SubagentStop` and no `StopFailure`; 18 starts, 10 stops, all 10 results. `try-1-395` took 3 attempts. The run file gives every attempt of one piece of work the same `key` and `label`. |
| `workflow-stall-all-attempts.ndjson` | One agent stalled on all 6 attempts: 6 starts and no stop for it, result `null`, a `<failures>` line; the run file ends with `{"type":"failed"}` for it. |
| `workflow-identical-subagents.ndjson` | 3 agents with the identical prompt and label: 3 agent ids, and in the run file 3 distinct keys (an identical label is not a restart). |
| `workflow-nested.ndjson` | A workflow of 2 agents that runs a saved workflow of 3 with `workflow()`: one run id, 5 agents whose hook events are alike in shape; only the run file tells the inner ones apart (`phase` `▸ child`). |
| `workflow-stopped-by-tool.ndjson` | A workflow of 3 stopped by the main agent's `TaskStop` (its PostToolUse returns `task_type` `local_workflow`) while 2 agents were in a Bash call: those 2 send `PreToolUse` and nothing after it, no `SubagentStop`, no `StopFailure`, and no notification arrives; the next `Stop` lists no background task. The run record says `Workflow aborted`. |
| `workflow-stopped-and-relaunched.ndjson` | A workflow of 3 stopped by `TaskStop` with 1 agent finished and 2 mid call, then relaunched with `resumeFromRunId` in the same turn (no `Stop` in between): the relaunch's PostToolUse has the same `runId` and a new `taskId`; the finished agent is replayed with no event; the 2 interrupted ones run again as 2 new agent ids; the earlier 2 never send a stop. One notification, for the new task id. |
| `agent-tool-background-return.ndjson` | An Agent-tool subagent in the background: the `Agent` PostToolUse returns `isAsync`, `status` `async_launched` and `agentId`; on return `SubagentStop` with `last_assistant_message`, then a `<task-notification>` whose task id is the agent id, status `completed`. |
| `agent-tool-failures-and-turn-limits.ndjson` | Four Agent-tool subagents, foreground and background, refused (`model_not_found`) and turn-limited: refused in the foreground, `StopFailure` then `PostToolUseFailure` on the main's `Agent` call; refused in the background, `StopFailure` then a notification with status `failed`; turn-limited in the foreground, no stop, and the `Agent` PostToolUse returns `status` `completed` with a note that it stopped at its turn limit; turn-limited in the background, no stop, and a notification `stopped at its 1-turn limit`. |
| `agent-tool-resumed-subagent.ndjson` | A turn-limited foreground subagent resumed with `SendMessage`: a second `SubagentStart` under the same `agent_id`, one more call, again no stop, then a notification for that agent id. |
| `terminal-clear-stop-restart.ndjson` | Typed at the terminal (the probe kit's three steps, marked in the prompts `marker A` to `marker C2`). A, lines 5 to 58: a workflow of 3 launched, then `/clear` while its agents sleep: `SessionEnd` reason `clear`, `SessionStart` source `clear` under a new session id; the new session's `Stop` still lists the workflow `running` under the same task id; the agents' later events carry the new session id; two agents end through `SubagentHandback` (no `last_assistant_message` on their stop), one with a plain final message; the notification lands in the new session with the original tool-use id. B, lines 59 to 94: a workflow of 3 stopped from the `/workflows` view with `x`; the kit asked for `x` on one agent and the whole run ended, and the recording cannot tell whether that `x` stopped the agent or the run: no event for its agents and no notification; the next `Stop` lists no background task, and the main agent's `TaskStop` answers `No task found`. C, lines 95 to 104: `/restart`, with no `SessionEnd` before it: `SessionStart` source `resume` under the same session id, with `seconds_since_last_response`, `context_tokens`, `prompt_cache_likely_expired` and `estimated_cache_write_usd`. The session ends with `SessionEnd` reason `prompt_input_exit`, no workflow running. Also seen: the client's internal agent sending `SubagentStop` with an empty `agent_type` and no `SubagentStart`; `PreModelSwitch`, `PostModelSwitch`, `PermissionRequest` (for `Workflow`), and `Notification` (`idle_prompt`). |

Four recorded probes are left out. `stall2` shows what
`workflow-stall-restarts.ndjson` shows. `stopwf2`'s slow agents finished
before the stop, so it shows no stop mid call. `outlive` shows a detached
`nohup` process outliving its workflow, not a treecontext worker, which is what
the rulings on workers ask about. `stopwf` stopped its workflow right after
launch: two agents send `SubagentStart` and nothing else, a shape the
committed set does not hold (in `workflow-stopped-by-tool.ndjson` the stopped
agents had begun a tool call); it can be added if a scenario needs it.

What these sessions do not hold: a workflow subagent stopped alone; a
workflow running when the session exits; two workflows running at once; a
workflow launched before a `/clear` and stopped after it; two `/clear`s
during one workflow; an Agent-tool subagent live across a `/clear`; a
workflow subagent resumed; a `StopFailure` with no `agent_id` (the main
agent's turn), or for a service error rather than a refusal; a `/restart`
that changes the session id; `SessionEnd` reasons `resume` and `logout`; a
compaction while a workflow runs; a workflow subagent in a worktree of its
own; a session killed with no end event; a `StopFailure` with any error
but `model_not_found` (all three recorded carry it, so a failure matcher of
that value would reach every recorded failure).
