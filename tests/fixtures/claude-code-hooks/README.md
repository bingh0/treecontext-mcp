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

## 2.1.328 (recorded 2026-11-19, Linux)

Twenty-one recordings of twenty-two headless sessions, recorded for the beta.5 workflow cut (D634) the
same way as the 2.1.327 headless set: `claude -p --model haiku
--permission-mode bypassPermissions` in a fresh probe directory whose project
settings registered the dump hook on all 33 events, the owner's own
configuration loaded (so treecontext's MCP server and hooks ran too, each
probe into a throwaway store; that the build installed on the probe machine was
0.1.0-beta.4 is the recorder's knowledge, not something a payload names), every
agent on haiku. Sanitized as
the 2.1.327 set: the probe directory reads `/probe/work` (a git worktree under
it `/probe/work/.claude/worktrees/<name>`), the client's project directory for
it `-probe-work`, the configuration directory `/home/dev/.claude`, the home
directory `/home/dev`; where the client cut a preview of the probe
directory's path short (`lastToolSummary` in a run record, ending in `…`) the
preview reads `/probe/work/…`. Every throwaway store name is kept as the
treecontext server reported it. `run-files/` as in 2.1.327: each workflow's
`journal.jsonl` and run record, nothing else.

Exceptions to the method, each said where it applies: one probe ran with the
model set to a name that does not exist (`main-turn-refused`), one with
`CLAUDE_CODE_MAX_OUTPUT_TOKENS=300` (`main-turn-output-cap`), the two worktree
probes differ in their `WorktreeCreate`/`WorktreeRemove` hooks, and the killed
session was ended with SIGKILL and followed by a second session.

| Recording | What it shows |
| --- | --- |
| `workflow-1-subagent-1-call.ndjson` | A workflow of 1 default subagent making 1 Bash call, ending with a plain final message. The main agent first runs treecontext's orientation (`ToolSearch`, `treecontext_status`). |
| `workflow-3-subagents-2-calls.ndjson` | 3 default subagents, 2 Bash calls each, plain final messages; the main agent makes no call of its own. |
| `workflow-2-subagents-no-calls.ndjson` | 2 default subagents, no tool call, plain final messages; the main agent makes no call of its own. |
| `workflow-main-agent-works-alongside.ndjson` | 3 default subagents, 2 Bash calls each (`sleep 4`, then `echo`), while the main agent makes 3 Bash calls of its own (2 in one batch, then 1). |
| `workflow-identical-read.ndjson` | 3 default subagents each `Read` `/probe/work/src/auth.ts` with the identical input (`{"file_path": ...}`), and the main agent makes the identical `Read` while they run. Asked to read it twice, subagent `a1` read it once and wrote in its final message that it had read it twice (three tries; the twice-read was never obtained). |
| `workflow-identical-notes.ndjson` | 3 default subagents each call `treecontext_insert` with the content `no issues found` (after `ToolSearch`). The tool reached them; the treecontext build installed on the probe machine (0.1.0-beta.4, the recorder's knowledge: no payload names a version) stamped the first insert `main` (`writer_src` `concurrent`) and answered the other two `deduplicated: true`, "already in your own lane". |
| `two-workflows-at-once.ndjson` | One message launching 2 workflows (`wf-a` of 3 subagents that sleep 8 s, `wf-b` of 2 quick ones): two `runId`s and task ids under one `prompt_id`; `wf-a`'s first `SubagentStart` (line 6) arrives before `wf-b` is launched (line 8), the other four after both launches; every start carries the one `prompt_id`, and a subagent's later events can carry the next prompt's (line 27); only `agent_transcript_path` on each `SubagentStop` (under `subagents/workflows/<runId>/`) tells the two runs' subagents apart; `Stop` lists both, then only `wf-a` after `wf-b`'s notification, then none. |
| `two-workflows-one-name-one-stopped.ndjson` | 2 workflows both named `audit-sweep`; the first stopped by `TaskStop` while its 2 subagents slept (they send `PreToolUse` and nothing after it); the next `Stop` lists only the second task id; the second ends with its notification. |
| `main-turn-refused.ndjson` | The session's model does not exist: the main agent's own `StopFailure` (`error` `model_not_found`) with no `agent_id` and no `agent_type`; no `Stop`; `SessionEnd` `other`. |
| `main-turn-output-cap.ndjson` | Run with `CLAUDE_CODE_MAX_OUTPUT_TOKENS=300`: the main agent's own turn hit the cap before calling any tool: `StopFailure` `error` `max_output_tokens`, no `agent_id`; no `Stop`. |
| `workflow-subagent-resume-refused.ndjson` | A workflow subagent that ended, then `SendMessage` to its agent id (read from the run's `journal.jsonl`): `PostToolUse` with `success: false`, "could not be resumed: No transcript found for agent ID"; no `SubagentStart`. |
| `agent-tool-resumed-after-summary.ndjson` | An Agent-tool subagent that ended with the summary `found 2 callers` (`SubagentStop` with that message), resumed with `SendMessage` (`success`, `resumedAgentId`): a second `SubagentStart` under the same `agent_id`, a second `SubagentStop` with `found 3 callers`, then a notification for that agent id. |
| `workflow-subagent-in-worktree.ndjson` | 2 subagents, the one labelled `a1` (agent `ae4d432b…`, final message `tree`) with `isolation: 'worktree'`, 2 Bash calls each. The worktree subagent's events carry `cwd` `/probe/work/.claude/worktrees/wf_<run>-1`; everything else (session id, `transcript_path`, its `agent_transcript_path` under the run) is as for the other. The worktree subagent's first Bash call (lines 12 and 13) has no `PostToolBatch` of its own: the batch at line 19 lists both of its calls. This probe registered no `WorktreeCreate`/`WorktreeRemove` hook (see the next row), so neither event is in it. |
| `workflow-worktree-create-hook-prints-no-path.ndjson` | The same script with the dump hook registered on `WorktreeCreate`: the client fires `WorktreeCreate` (`name` `wf_<run>-1`), takes the hook's empty output as no worktree path, and the worktree subagent fails before it starts (no `SubagentStart`; result `null`; `<failures>` "WorktreeCreate hook failed: hook succeeded but returned no worktree path"). |
| `workflow-turn-limits-3-and-6.ndjson` | 2 subagents of custom types `limited3` (`maxTurns: 3`) and `limited6` (`maxTurns: 6`), told to make 8 calls: 3 and 6 Bash calls, no stop event and no failure for either; results `""`. |
| `agent-tool-turn-limit-6.ndjson` | An Agent-tool subagent of type `limited6` in the foreground: 6 Bash calls, no stop event; the `Agent` PostToolUse says it stopped at its 6-turn limit. |
| `workflow-relaunch-2-replayed-1-ran.ndjson` | 3 subagents, 2 finished and 1 in a Bash call when `TaskStop` stopped the run; relaunched with `resumeFromRunId`: same `runId`, new task id, 1 new `SubagentStart` (the unfinished piece run again), the 2 finished replayed with no event. In the run file the re-run has the same `key` as the stopped attempt. |
| `workflow-relaunched-twice-none-replayed.ndjson` | 3 subagents stopped mid call, relaunched, stopped mid call again, relaunched again: three task ids under one `runId`, 9 subagent ids, 3 stops (the third launch's). The run file gives each piece of work one `key` across all three launches and a single `launched` line. |
| `workflow-relaunch-of-finished-run.ndjson` | A finished run of 3 relaunched with `resumeFromRunId`: a new task id, no `SubagentStart`, all 3 replayed; its notification reports 0 subagent tokens. |
| `workflow-named-agent-type.ndjson` | A workflow script starting 2 subagents of the custom type `reviewer`, 1 Bash call each: `agent_type` `reviewer` on every event. |
| `session-killed-with-workflow-running.ndjson` | Two sessions. The first launched a workflow of 3 subagents (each in a 40 s Bash sleep) and was killed with SIGKILL 14 s after its start: its last events are the subagents' `PreToolUse`; no hook fired after the kill (no `SessionEnd`, `SubagentStop`, `PostToolUse` or `StopFailure`). The second, started 20 s later in the same directory, is a new session id with `SessionStart` source `startup` and nothing about the first, and its `Stop` lists no background task. Its run file stops after the 3 `started` lines; the run record was never written. |

What the run files add: a subagent's `key` is the same for the same script
position and prompt in different runs (`q1` has one key in two unrelated
runs), and the same across a relaunch's re-runs of an interrupted piece of
work, so the key joins a relaunch's re-run to its earlier attempt as it joins a
stall's restart.

What these sessions do not hold: a stall after 1 or 3 tool calls (a stall
window does not run while a tool call runs, and windows short enough to trip
between turns tripped before the first call or never, in three tries); a
subagent failing on something other than a refusal (with a 1500-token cap the
subagent was not cut off); one subagent making the identical call twice; a
compaction while a workflow runs (headless cannot start one while its own
workflow runs).

Recorded and left out, as attempts that did not show what they were run for:
`aglimit-1` (the Agent-tool subagent of type `limited6` ran its eight commands
as one combined call, so no turn limit was reached; `agent-tool-turn-limit-6`
is the retry), `wsame-1` (the first try of two workflows of one name; the
committed `two-workflows-one-name-one-stopped` is the retry), `wident-1` and
`wident-2` (the first two of the three tries for one subagent reading a file
twice), `wstall-1`, `wstall-2` and the `wstall` probe itself (the three tries
for a stall after 1 or 3 calls: windows that tripped before the first call or
never), and an output-cap run at
`CLAUDE_CODE_MAX_OUTPUT_TOKENS=1500` in which the subagent asked for a long
essay was not cut off (the committed `main-turn-output-cap` ran at 300 and
caught the main agent's own turn instead).

## 2.1.330 (recorded 2026-11-21, Linux)

Twelve recordings, made for the beta.5 workflow cut with the recording script
`docs/review/beta5-recording-script.md`. Unlike the 2.1.327 and 2.1.328
headless sets, every one of these is an interactive session at a terminal: the
owner started `claude --model haiku --permission-mode bypassPermissions` in a
fresh probe directory (the dump hook registered on all 33 event names by
`setup-recording.sh`), pasted the prompts (the first prompt of each main session
holds a `<pasted_content>` block), and typed the `/clear`, the `/exit` and the
`say hello` turns. Each `.ndjson` is the dump files in name order, one payload
per line. The Claude Code version of each session was read from the client's own
transcripts (the `version` field, one value per line); it was not assumed. Every
session of every recording here is `2.1.330`, so all twelve sit in this folder.
The main agent and every subagent ran on `claude-haiku-5-5` (the `model` of
each main session's `SessionStart`, and `defaultModel` and each agent's `model`
in the run records); the main sessions ran at effort `medium`. The `treecontext
--version` on the probe machine reads `0.1.0-beta.4`; as before, no payload
names it. The owner's own configuration was loaded: the treecontext MCP server
and hooks ran too, each recording into a throwaway store of its own
(`rec1a-5a2ff3`, `rec1b-926645`, `rec1c-983302`, `rec1e-02bd8a`, `rec4a-c5936d`,
`rec4b-bec025`, kept as the server reported them), and `InstructionsLoaded`
names the user's instruction file (the path only).

Scrubbed as the 2.1.327 and 2.1.328 sets, with the same five substitutions in the
same order, plus one more:

| Order | What it is | Becomes |
| --- | --- | --- |
| 1 | the client's folder name for the scratch path | `-probe-work` |
| 2 | the scratch directory (a different one for each recording) | `/probe/work` |
| 3 | the client's configuration directory | `/home/dev/.claude` |
| 4 | the home directory | `/home/dev` |
| 5 | the user name, as a whole word | `dev` |
| 6 | the client's warning that the sign-in is about to end: the whole notice, from `Warning:` to the end of its last sentence | `[sign-in notice removed]` |

The sixth is new with this set. It is text the client wrote into the output of
a `treecontext run` worker (the worker is a `claude -p` process; its output
carries the warning on the line after the store line), and it states when the
owner's sign-in ends. It is replaced as one whole piece, 26 times: lines 19 and
20 of `workflow-1-subagent-1-worker`; 22, 23, 27, 28 of
`workflow-2-subagents-1-worker-each`; 19, 20, 32, 33, 38, 39, 46, 47, 56, 57 of
`workflow-2-subagents-chains-of-2-and-3-workers`; 35, 36, 43, 44 of
`workflow-worker-before-and-after-clear`; 28, 29 of
`workflow-worker-clear-bare-sleep-refused`; 37, 38, 42, 43 of `workflow-worker-starts-a-worker`. Each pair is a `PostToolUse` and the
`PostToolBatch` that repeats it. Nothing else on those lines changed. The user
name as a whole word occurred only inside the paths of substitutions 1 to 4, so
substitution 5 changed nothing in this set. The scrub changed no event name, no
key order and no line count (checked line by line against the raw files), and a
search for the user name, the home directory, the scratch directories and the
host name finds none of them.

Read and scanned, every line of every recording and run file (D577): the
prompts (the owner's pasted scripts and the framed worker prompts), every final
and intermediate message, every `tool_input` and `tool_response`, the
`InstructionsLoaded` and `SessionStart` fields, the run records and the
journals. What was found and the ruling on each:

- the sign-in warning (above): replaced; the only private text found;
- the store names (`rec1a-5a2ff3` and the five others): kept, as the earlier
  sets keep every throwaway store name; each store was made for the recording
  and holds only that recording's own events, at
  `/home/dev/.treecontext/stores/<name>/treecontext.db`; the
  `treecontext_status` and `treecontext_query` results in
  `workflow-worker-before-and-after-clear` (lines 53, 56),
  `workflow-worker-clear-bare-sleep-refused` (40, 43),
  `terminal-clear-with-subagents-running` (36, 38) and
  `terminal-two-clears-with-subagents-running` (36, 38, 51) quote only the
  probe's own earlier turns and tool calls (read in full);
- `workflow-detached-worker-alive-at-result` line 22 (a `pgrep -af` listing):
  a process id, the worker's own command line, the client's shell-snapshot path
  under `/home/dev/.claude/shell-snapshots/`, `/tmp/claude-814f-cwd` and the node
  install path `/home/dev/.nvm/versions/node/v24.22.3/bin`; kept, nothing but
  the probe's own process and an ordinary tool path;
- `InstructionsLoaded` (the first lines of each main session and the start of
  each worker): the path `/home/dev/.claude/CLAUDE.md` and `memory_type`
  `User`; the payload carries none of the file's text; kept;
- the model's own remarks (that `pause.sh` only runs `sleep`, the
  re-orientation after each `/clear` that reports no resume pointers): about the
  probe only; kept;
- the `treecontext run` worker's own words (`exited with code 0 and is
  retired`, the worker session names `worker-<hex>`, summary row ids):
  treecontext's output for a throwaway store; kept;
- session ids, agent ids, task ids, run ids, tool-call ids, prompt ids, the
  `/tmp/claude-1000/-probe-work/...` task paths and every process id: the
  client's or the machine's own; kept as in the earlier sets.

Nothing was left out for private text. The run files are the client's own
`journal.jsonl` and run record for each workflow run, at
`run-files/<recording>/<session>/subagents/workflows/<runId>/journal.jsonl` and
`run-files/<recording>/<session>/workflows/<runId>.json`, scrubbed the same way
(the sixth substitution found nothing in them); the agents' own transcripts and
the saved scripts are left out. A run's journal lies under the session that
launched it and its run record under the session that was current when it
finished, so after a `/clear` they sit in different session folders (the four
recordings with a `/clear`). Where no session saw the run finish (the two
`/exit` recordings) there is a journal and no run record, as in
`session-killed-with-workflow-running`; the backgrounded one's journal is in
both of its sessions' folders, byte for byte alike. As in 2.1.327, the event
list's guard counts only `.ndjson` files, and run files are never replayed.

New facts these recordings hold:

- **The client refuses a bare `sleep`.** A Bash call whose command is only
  `sleep N` (here 25, 40 and 60) is not run. The client sends no `PreToolUse`,
  no `PostToolUse` and no `PostToolUseFailure` for it. The only event is the next
  `PostToolBatch`, whose call's `tool_response` is the string
  `<tool_use_error>Blocked: standalone sleep 25. To wait for a condition, use
  Monitor with an until-loop (e.g. `until <check>; do sleep 2; done`). To wait
  for a command you started, use run_in_background: true. Do not chain shorter
  sleeps to work around this block.</tool_use_error>` (the number is the
  command's). It is at line 20 of `workflow-detached-worker-alive-at-result`, and
  at lines 23 and 24 of `workflow-worker-clear-bare-sleep-refused` (one in a
  `treecontext run` worker, one in a workflow subagent). A subagent told to run
  one reports the refusal in its final message (lines 30 and 51 there, and the
  run record's `result` for it). `sh pause.sh N` is not refused (the other
  recordings).
- **An untyped `SubagentStop`.** After a main-agent turn the client sends a
  `SubagentStop` for a helper of its own that is not one of the workflow's
  agents: `agent_type` is the empty string, `agent_id` is an id that no
  `SubagentStart` announced, `agent_transcript_path` is
  `<project>/<session>/subagents/agent-<id>.jsonl` (not under
  `subagents/workflows/<runId>/`), and it carries `background_tasks` and
  `session_crons` like the others. `last_assistant_message` is a few words such
  as `check the workflow result` in some and absent in others. It comes right
  after the turn's `Stop` (line 12 of `workflow-1-subagent-1-worker`, line 52 of
  `workflow-reviewers-under-a-brief`) or after the last turn of the session. It
  is in every recording of this set except `terminal-exit-with-workflow-running`.
  A reading that takes every `SubagentStop` for a subagent finishing must tell
  these apart by `agent_type` and by the missing `SubagentStart`. That it is the
  client's own suggestion helper is the recorder's reading; no payload names it.
- **`SessionStart` with `source` `fork`.** After the choice to move to the
  background and exit (`terminal-exit-move-to-background` line 19) a new session
  id starts with `source` `fork`, carrying `seconds_since_last_response` (30),
  `context_tokens` (45093), `prompt_cache_likely_expired` (false) and
  `estimated_cache_write_usd` (0.009), and no `model`. An `InstructionsLoaded`
  (line 20) and a `UserPromptSubmit` (line 21) follow under the new session id.
- **The failed notification.** That `UserPromptSubmit`'s prompt is a
  `<task-notification>` with three children only: `<task-id>` (the original
  task), `<status>failed</status>` and `<summary>` ("Background workflow ... was
  checkpointed for the background fork but could not be resumed (a carried
  workflow runs again only through the Workflow tool). To resume manually:
  Workflow({scriptPath: ..., resumeFromRunId: ...})"). It has no `tool-use-id`,
  no `output-file`, no `result`, no `diagnostics` and no `usage`, unlike the
  `completed` notifications. The fork's `Stop` (line 26) lists no background
  task.
- **A workflow subagent's shell holds the launching session's id, not its own
  agent id.** The `env | grep -E "^(CLAUDE|AI_AGENT)"` of a subagent
  (`workflow-worker-starts-a-worker` line 23; the script's own filter dropped
  names containing token, key, secret or auth) printed eleven variables:
  `AI_AGENT` (`claude-code_2-1-330_agent`), `CLAUDECODE` (1),
  `CLAUDE_CODE_CHILD_NOTES_DIR` (the main session's task directory under
  `/tmp/claude-1000/-probe-work/<session>`), `CLAUDE_CODE_CHILD_SESSION` (1),
  `CLAUDE_CODE_ENTRYPOINT` (`cli`), `CLAUDE_CODE_EXECPATH`
  (`/home/dev/.local/share/claude/versions/2.1.330`),
  `CLAUDE_CODE_MESSAGING_SOCKET` (`/run/user/1000/cc-socks/<pid>.sock`),
  `CLAUDE_CODE_SESSION_ATTENDED` (1), `CLAUDE_CODE_SESSION_ID`, `CLAUDE_EFFORT`
  (`medium`) and `CLAUDE_PID`. `CLAUDE_CODE_SESSION_ID` is the main session's id
  (the `session_id` of every main-session payload), and `CLAUDE_PID` the main
  client's process id. **No variable names the subagent's own agent id.** A
  worker a subagent starts with `--parent "$CLAUDE_CODE_SESSION_ID"` therefore
  declares the launching session, and a worker started by that worker, whose
  own shell holds its own Claude session id, declares the outer worker's
  session (the owner's description; the payloads show only the unexpanded
  `$CLAUDE_CODE_SESSION_ID` in the command).

| Recording | What it shows |
| --- | --- |
| `workflow-1-subagent-1-worker.ndjson` | 30 lines, 2 sessions. A workflow of 1 subagent that runs one `treecontext run --run wfw1a --role probe-worker ... -- claude -p --model haiku` in a Bash call. Main session, lines 1 to 12 and 19 to 30: launch 3 to 5, `SubagentStart` 6, `Stop` 10 (workflow `running`), the subagent's `PreToolUse` 11, an untyped `SubagentStop` 12, its `PostToolUse` 19 (the worker's stdout: store line, notice, `ok`, treecontext's retire line) and `PostToolBatch` 20, `SubagentStop` 21, the notification 22, a later turn 23 to 28, an untyped `SubagentStop` 29, `SessionEnd` `prompt_input_exit` 30. The worker is a session of its own, lines 13 to 18, under a different session id, with no `agent_id`, no `agent_type` and no link to the workflow or the subagent: `InstructionsLoaded`, `SessionStart` `startup`, `UserPromptSubmit` (treecontext's framing: "you are a one-off probe-worker worker of the run ..."), the answer `ok`, `Stop`, `SessionEnd` `other`. It starts and ends inside the subagent's Bash call. |
| `workflow-2-subagents-1-worker-each.ndjson` | 36 lines, 3 sessions. Two subagents each run one worker. Main session: launch 3 to 5, `SubagentStart` 6 and 8, `Stop` 10, the two Bash calls 11 and 14 (`ok1`, `ok2`), their `PostToolUse` 22 and 27, `SubagentStop` 29 and 30, notification 31, an untyped `SubagentStop` 35, `SessionEnd` 36. Two worker sessions, each its own session id, overlapping in time: the first at lines 12 to 15 and 19 to 21 (prompt `ok1`), the second at 16 to 18 and 24 to 26 (prompt `ok2`); each ends `SessionEnd` `other`. Both reported the one store `rec1b-926645`. |
| `workflow-2-subagents-chains-of-2-and-3-workers.ndjson` | 63 lines, 6 sessions. Two subagents, one running a chain of 2 workers (`a1`, `a2`, subagent `a4f4ad`) and one a chain of 3 (`b1` to `b3`, subagent `af57c3`), each call started after the one before it ended: the chain-of-2's `PreToolUse` at 11 and 21 with `PostToolUse` at 19 and 38; the chain-of-3's `PreToolUse` at 22, 37 and 48 with `PostToolUse` at 32, 46 and 56. Five worker sessions, one per call (`a1` 14 to 18; `a2` 25, 27, 35, 36; `b1` 26, 28, 30, 31; `b2` 41 to 45; `b3` 50 to 55). `SubagentStop` 52 and 58, notification 59 (`agents_done` 2, `tool_uses` 5), untyped `SubagentStop` 12 and 62. |
| `workflow-detached-worker-alive-at-result.ndjson` | 30 lines, 2 sessions. One subagent starts a worker detached (`nohup treecontext run ... &`, line 12; its `PostToolUse` 13 has empty stdout, 33 ms), returns `started` (`SubagentStop` 18), and the notification arrives (19) while the worker lives: the next turn's `pgrep` (21 to 23) lists the worker's process, `treecontext run --run wfw1d`, still running. The worker is a session of its own (lines 15 to 17 start it; 26 to 28 end it, `SessionEnd` `other`, after the main turn's `Stop` at 25): it stops after the workflow's result. **The worker did not wait.** It was told to run the bare `sleep 60`, which the client's Bash tool refused (`PostToolBatch` line 20, wording above), so its final message (26) says the sleep did not run and it never answers `late`. The recording shows a worker alive when the result arrives, not one that slept the minute. Untyped `SubagentStop` 11 and 29. |
| `workflow-worker-before-and-after-clear.ndjson` | 65 lines, 4 sessions. A workflow of 2 subagents, `before` (a worker whose prompt runs `sh pause.sh 40`) and `after` (`sh pause.sh 25`, then a worker). The `/clear` was typed with `before`'s worker already running (that worker's session is lines 20 to 23 and 38 to 42; it ends after the clear). `SessionEnd` `clear` at 24, `SessionStart` `clear` at 25 (session id 2db2614f becomes 004cd6c4). `after`'s `PostToolUse` of `sh pause.sh 25` (26, 27) and its next call, the worker (28, `PostToolUse` 35, 36), and the `SubagentStop` of `after` and `before` (37, 45) all carry the new session id. The worker started after the clear is a third session (29 to 34). The notification (46) lands in the new session, which re-orients through treecontext (48 to 64: `ToolSearch`, `treecontext_status`, `treecontext_query`) and ends `prompt_input_exit`. Untyped `SubagentStop` 17. |
| `workflow-worker-clear-bare-sleep-refused.ndjson` | 52 lines, 3 sessions: **the first try of the one above**, kept as a second recording. `SessionEnd` `clear` at 20, `SessionStart` `clear` at 21. It shows a subagent's Bash call that began before the `/clear` ending under the new session id: `PreToolUse` at line 16 under the old session id, `PostToolUse` and `PostToolBatch` at 28 and 29 under the new one. It also holds the refusal's own text: the bare `sleep 40` in the worker (line 23) and `sleep 25` in the `after` subagent (line 24), each only a `PostToolBatch`. So only one worker ran (its session: 17, 18, 22 to 27). The notification (32) carries `after`'s refusal message as that subagent's result; `after` stops at 30, `before` at 31. Untyped `SubagentStop` 19 and 51. |
| `workflow-reviewers-under-a-brief.ndjson` | 74 lines, 1 session. The agent type `reviewer` (a custom agent file in the probe directory, model haiku) under a brief. Lines 3 to 12: the brief, written with `treecontext_insert` (`metadata` `kind` `brief`, `brief_for` `reviewer`), and an untyped `SubagentStop` 12. Lines 13 to 52, a workflow of two reviewers and two default subagents: `SubagentStart` 16 (`workflow-subagent`), 17 (`reviewer`), 19 (`workflow-subagent`), 20 (`reviewer`). Each reviewer writes a checkpoint with `treecontext_insert` (`kind` `checkpoint`, `run` `wrev`, `key` `review`) before it stops: lines 39, 40 and 42, 43, whose `PostToolUse` answers carry `checkpoint` numbers 1 and 2, `writer` `main`, `writer_src` `concurrent` and both reviewers as `writer_candidates`. Then the stops: the defaults 34 and 38, the reviewers 47 and 48 (`agent_type` `reviewer` on every event of theirs, `PreToolUse` included). Notification 49, untyped `SubagentStop` 52. The second launch, lines 53 to 70, one reviewer: `SubagentStart` 56, checkpoint 66 and 67 (number 3, one candidate), `SubagentStop` 69, notification 70; untyped `SubagentStop` 65 and 73; `SessionEnd` 74. |
| `terminal-exit-with-workflow-running.ndjson` | 24 lines, 1 session. `/exit` typed with the workflow running, choice **1. Exit and stop tasks**. (The owner's report of the client's prompt: "Background work is running. The following will stop when you exit:", the workflow and the two shells listed, then `1. Exit and stop tasks`, `2. Move to background and exit`, `3. Stay`.) Launch 8 to 10 (the main agent first read `pause.sh`, 4 to 7), three `SubagentStart` (11, 16, 17), the two `sh pause.sh 90` calls with a `PreToolUse` each (18, 19) and no `PostToolUse`, the fast subagent complete (20 to 23, `SubagentStop` 23), then `SessionEnd` `prompt_input_exit` at 24, the last line: no `SubagentStop` for the two in their pause, no notification, nothing after. An earlier run of the same thing (`dump-try2`, 18 lines) has the same events in the same order from the launch on, minus the `pause.sh` read; it is not committed. |
| `terminal-exit-move-to-background.ndjson` | 28 lines, 2 sessions. The same, choice **2. Move to background and exit**. (The owner's report: after the choice the terminal printed `backgrounded · <id>`, the `claude agents / attach / logs / stop` hints, and "2 running workflow subagents restart from the beginning; 1 finished subagent is kept.") Lines 1 to 17 as above (the main agent did not read `pause.sh` this time); `SessionEnd` `prompt_input_exit` at 18; then the fork under a new session id: `SessionStart` `fork` 19, `InstructionsLoaded` 20, the `failed` notification 21 (shapes above), the model's reply 22 to 26 (`Stop` lists no background task), an untyped `SubagentStop` 27 (`resume the workflow`), and `SessionEnd` `other` 28 (the owner's report: he ran `claude stop`). No `SubagentStart` for the two slow subagents in the fork. |
| `terminal-clear-with-subagents-running.ndjson` | 60 lines, 2 sessions. `/clear` typed with two subagents inside `sh pause.sh 90` and one finished: `SubagentStop` of the fast one at 25, `PreToolUse` of the two slow ones at 26 and 27, `SessionEnd` `clear` at 28, `SessionStart` `clear` at 29 (a3a7e1fd becomes 6672efdb). `say hello` (typed) at 30; the new session's `Stop` (43) lists the workflow `running`; the slow ones' `PostToolUse` (45, 48) and `SubagentStop` (47, 50) carry the new session id, and the notification (51) arrives there with the original launch's tool-use id. A second `say hello` 56; untyped `SubagentStop` 44, 55 and 59; `SessionEnd` `prompt_input_exit` 60. |
| `terminal-two-clears-with-subagents-running.ndjson` | 71 lines, 3 sessions. The same with two `/clear`s (a 110-second pause) and a `say hello` turn between them: `SessionEnd` `clear` 28 and 43, `SessionStart` `clear` 29 (1de03e20 becomes 6500716c) and 44 (becomes a489313c); `say hello` at 30, 45 and 67; the `Stop` after each of the first two (41, 55) still lists the workflow `running`; the slow ones end in the third session (`PostToolUse` 57, 59, `SubagentStop` 61, 62) and the notification (63) lands there. Untyped `SubagentStop` 25, 42, 56, 66 (`Stay silent.`) and 70; `SessionEnd` `prompt_input_exit` 71. |
| `workflow-worker-starts-a-worker.ndjson` | 53 lines, 3 sessions: the main session (`a94d124f`), the outer worker (`89abb741`, lines 27 to 41) and the inner worker (`bdb9d056`, lines 31 to 36), the latter nested inside the former's Bash call. Before the launch the main agent read `outer-task.md` (4, 5) and ran `command -v treecontext; treecontext run --help` (6, 8; the tool's own usage text, kept). One default subagent (`SubagentStart` 12, `Stop` 21 with the workflow `running`) makes two Bash calls: the `env | grep` listing (22, 23; variables in the new facts above) and then `treecontext run --run wfw1f ... --parent "$CLAUDE_CODE_SESSION_ID" --prompt-file outer-task.md -- claude -p ...` (26, `PostToolUse` 42). The outer worker (`UserPromptSubmit` 29: "Run this one Bash command exactly as written, once, then reply with only the word outer") runs `treecontext run ... --prompt-file inner-task.md` (30, `PostToolUse` 37); the inner worker answers `inner` (33 to 36, `SessionEnd` `other`) before the outer answers `outer` (39 to 41); neither worker session carries an `agent_id`. The subagent stops `done` (44), the notification arrives (45), and the main agent reads the run's journal with `cat` (46, 47). Untyped `SubagentStop` 25 and 52; `SessionEnd` `prompt_input_exit` 53, so the recording is complete. The sign-in notice is replaced at lines 37, 38, 42 and 43. The uid `1000` in `/run/user/1000` and `/tmp/claude-1000` is kept, as in the earlier sets; the variable names, the session id and the process id are kept; the paths take the standing substitutions. |

What differs from the script, by recording: the detached worker's `sleep 60` was
refused, so it did not wait (above); the first try of the `/clear` recording
had both `sleep`s refused, which is why it is kept and why the retry used
`sh pause.sh`; `terminal-exit-with-workflow-running` has a `pause.sh` read by the
main agent that the script did not ask for; the two `terminal-*clear*`
recordings have `say hello` turns the owner typed after each `/clear`. What these recordings do not hold: a brief read back by the reviewer
that writes the checkpoint (the brief and the checkpoints were written, not
queried); a worker that sleeps through a detached minute; the two slow
subagents running again in the fork (the notification says they are not
resumed). (Two things this list once named as missing are held since: a
`claude agents` view, by `terminal-fork-with-workflow-running`, and a session
attached from a second terminal, by `terminal-fork-copy-takes-a-turn-then-stopped`;
both are described below.)

### Four more 2.1.330 recordings: `/branch`, `/fork` and `--fork-session`

Four further interactive recordings of the same day and client (Claude Code
2.1.330, `claude --model haiku --permission-mode bypassPermissions` in a fresh
probe directory, the dump hook on every event name), made for the beta.5
workflow cut. Each is the dump files in name order, one payload per line, no
event dropped or reordered. The main sessions ran on `claude-haiku-5-5`; the
two sessions of the `claude agents` screen in the third recording report
`claude-sonnet-5-5`. They are scrubbed with the same substitutions 1 to 5 as
the set above, in the same order. The sixth (the sign-in notice) found nothing
to replace: none of these recordings has a `treecontext run` worker. Counts
of the substitutions: the folder name 98 + 112 + 124 + 36, the scratch
directory 40 + 52 + 57 + 17 and the configuration directory 58 + 64 + 73 + 21
(in the order of the table below), and the home directory and the user name
as a whole word nothing further, because every occurrence sat inside the
strings of substitutions 1 to 3. The first two recordings were made in one
probe directory (`rec5a`), so they share the scratch path. The recordings'
dump file counts equal their line counts. A read of every `prompt`,
`last_assistant_message`, `delta`, `tool_input`, `tool_response` and
`session_title` found no private text: the pasted workflow script, the probe's
own commands (`echo quick`, `sh pause.sh 90`, `cat pause.sh`, `echo one`), the
words `say hello` and `probe`, and the model's remarks about the probe's own
sessions. The search for the usual suspects hits only `task-` (`sk-`),
`context_tokens` and `subagent_tokens` (`token`) and the substituted
`/home/dev/.claude` paths. As before, session, agent, task and prompt ids, the
`/tmp/claude-1000/...` paths and the `session_title` (the first words of the
pasted prompt, then `(Branch)` or `(Branch 2)`) are kept. No run files are
committed for these four (the client's `journal.jsonl` for them was not
collected).

| Recording | What it shows |
| --- | --- |
| `terminal-branch-with-subagents-running.ndjson` | 40 lines, 2 sessions. A workflow of three subagents (`fast`, `slow1`, `slow2`); `/branch` typed while the two slow ones are inside `sh pause.sh 90` (their `PreToolUse` at 16, 17). `SessionEnd` with `reason` `resume` at 19 ends the original (ea16ae82); `SessionStart` with `source` `fork` at 20 starts the branch (f6baaacd; it has a `session_title` ending `(Branch 2)`, `seconds_since_last_response` 3, `context_tokens` 45179, and no `InstructionsLoaded` follows). The two slow subagents' `PostToolUse` (25, 26), `PostToolBatch` (27, 28) and `SubagentStop` (29, 30), and the `<task-notification>` (31, `completed`, with a result), all arrive under the branch's session id. The branch's `Stop` (23) still lists the workflow as `running`; the original ended at 19 with no `Stop` after it. Untyped `SubagentStop` at 15, 24, 35 and 39. |
| `terminal-branch-after-workflow-finished.ndjson` | 48 lines, 2 sessions. The same workflow, with `/branch` typed after the notification (29) and the main turn's `Stop` (31) arrived: nothing is running to carry. `SessionEnd` `resume` 32, `SessionStart` `fork` 33 (0c19f5bf, title ending `(Branch)`, `seconds_since_last_response` 0). Everything after it is the branch's own: a `probe` prompt (35) and two `say hello` turns (40, 44), each `Stop` with an empty `background_tasks`; no subagent or notification event arrives under it. The only `SubagentStop` events under the branch are untyped ones (34, 39, 43, 47). The main agent read `pause.sh` first (4 to 7), which the script did not ask for. |
| `terminal-fork-with-workflow-running.ndjson` | 54 lines, 6 session ids. `/fork` typed while the workflow runs. `SessionStart` `fork` at 21 (c28e13bd, `seconds_since_last_response` 3, `context_tokens` 44988) starts a background copy; the original (70dc2789) gets no `SessionEnd` at that point and carries on: its own `say hello` (23), its two slow subagents' `PostToolUse` and `SubagentStop` (31 to 36), and the `completed` notification (37). The copy has only `InstructionsLoaded` (22) until its `Notification` (53, `idle_prompt`) and its `SessionEnd` `other` at 54 (after `claude stop`). Between them: two visits to the `claude agents` screen, lines 27 to 30 and 48 to 51. Each starts a session with `agent_type` `claude` (813d7995, 3270414a; `SessionStart` `startup`, `InstructionsLoaded`), ends it with `SessionEnd` `other`, and also sends a `SessionEnd` `other` for a session id that had no start (1b4a7868, ba5101bb). The original's exit is `SessionEnd` `prompt_input_exit` at 52. |
| `terminal-fork-session-flag.ndjson` | 17 lines, 2 sessions. A finished session (one `echo one` turn, 1 to 8, exit `prompt_input_exit` at 10), then `claude --continue --fork-session`: `SessionStart` `fork` at 11 under a new id (5fa3e940; `seconds_since_last_response` 17, `context_tokens` 43377, no `model`), an `InstructionsLoaded` (12), a `say hello` turn (13 to 15) and `SessionEnd` `prompt_input_exit` (17). Untyped `SubagentStop` at 9 and 16. |

These four hold what the note above listed as missing, a `claude agents`
view (the third recording). The `attach` view the note also listed is held by
`terminal-fork-copy-takes-a-turn-then-stopped`, in the last section below.

They are replayed by `features/journal-forks.feature`
(`tests/journal/steps/journal-forks.steps.ts`), each recorded session's
hooks under a client stand-in process of its own (`replayPerSession`,
tests/journal/standins.ts): the original and the branch of a `/branch`
share one, a copy, a background fork and a `claude agents` screen session
each have their own. No payload names a process, so which sessions share one
is the test's assumption (D897), not the recording's.

The forks' transcripts (`transcripts/`) are reduced projections of the
client's own transcript files of five forks, one file each, named by the
fork's session id: the `/fork` copy of `terminal-fork-with-workflow-running`
(`c28e13bd-…`), the `--fork-session` copy of `terminal-fork-session-flag`
(`5fa3e940-…`), the branch of `terminal-branch-with-subagents-running`
(`f6baaacd-…`) and the fork of `terminal-exit-move-to-background`
(`4b06f3ae-…`) and the `/fork` copy of
`terminal-fork-copy-takes-a-turn-then-stopped` (`fcdf3c67-…`, added later from
the client's finished file, 73 lines of which 64 are kept). For each row of the client's file only the keys `type`,
`sessionId`, `session_id`, `requestSessionId`, `uuid`, `parentUuid` and
`timestamp` are kept, where the row has them, in that order, and of a
`forkedFrom` object (the branch's carried rows only) its `sessionId` alone;
the client's provenance rows (`type` `derived-from`) keep exactly `type`,
`v`, `sessionId` and, of each entry of `sessions`, `type`, `id` and `via`;
every other key is dropped (every `message`, `content`, `cwd`,
`attachment`, `version`, `gitBranch`, account and organisation field and
the rest), and the rows whose `type` is `ai-title`, `agent-name` or
`session-owner` are dropped whole. Nothing else is changed, added or
reordered: the ids and timestamps are the client's. They are read by the
fork link as the client's transcript (src/forks.ts `originFromTranscript`):
the provenance row first (its `via` is `background` for the two `/fork` copies,
`fork` for the `--fork-session` copy and the background fork, `branch` for
the branch, whose transcript holds a second row naming the original with
`branch` and `fork`), then the rows carried from the original, which name
its session in `session_id` or `requestSessionId` while their `sessionId`
is the fork's (D901).

### Three more 2.1.330 recordings: reviewers across three launches, and workers started by the second of three subagents

Three further interactive recordings of the same day and client (Claude Code
2.1.330, `claude --model haiku --permission-mode bypassPermissions` in a fresh
probe directory, the dump hook on every event name, the owner's configuration
and the treecontext MCP server and hooks loaded, each into a throwaway store).
Each is the dump files in name order, one payload per line, no event dropped or
reordered. The main agent and every subagent ran on `claude-haiku-5-5`. The dump
carries no hook output, so treecontext's own session-start text does not appear
except where a `treecontext run` worker's `UserPromptSubmit` quotes it. Scrubbed
with the same six substitutions in the same order as the sets above. Counts, for
the three recordings in the order of the table below: the client's folder name
230, 109 and 124; the scratch directory 97, 56 and 70; the configuration
directory 131, 70 and 83; the home directory and the user name as a whole word
nothing further, because every occurrence sat inside the strings of substitutions
1 to 3. The sixth (the sign-in notice, from `Warning:` to the end of its last
sentence) is replaced 6 times: lines 41 and 42 of
`workflow-3-subagents-second-starts-1-worker`, and 44, 45, 59 and 60 of
`workflow-3-subagents-second-starts-2-workers` (each pair is a `PostToolUse` and
the `PostToolBatch` that repeats it); `workflow-reviewers-one-then-one-then-two`
has no worker and no notice. The scrub changed no event name, key order or line
count. Run files are committed for all three under
`run-files/<recording>/<session>/`: 3 journals and 3 run records for the
reviewers recording, 1 and 1 for each of the others, scrubbed the same way (each
run record holds the folder name once and the configuration directory once, so
those two substitutions changed one place each; the journals held none of the
strings).

Read and scanned, every line of every recording and run file: the owner's
pasted scripts, the brief, the framed worker prompts, every final and
intermediate message, every `tool_input`, `tool_response` and `tool_calls`
entry, the run records and the journals. Nothing private was found beyond the
sign-in notice. Kept, with the reason:

- the store names `rec1g-6fcaf5` and `rec1h-da2341` (`Store from binding:` line):
  throwaway stores made for the recording, as in the earlier sets;
- `/home/dev/.nvm/versions/node/v24.22.3/bin/treecontext`, in the output of
  `command -v treecontext` and `which treecontext` (lines 6 and 7, 29 and 30 of
  `workflow-3-subagents-second-starts-2-workers`): the ordinary install path of
  the binary, already present in 2.1.330's `workflow-detached-worker-alive-at-result`;
- the text of `worker-task.md` (one sentence asking the worker to call
  `treecontext_insert` once), quoted in the `Read`, `cat` and framed-prompt
  payloads: the recording's own task;
- worker session names `worker-<hex>`, summary row and node ids, session, agent,
  task and tool-use ids and the `/tmp/claude-1000/...` task paths: the client's
  or treecontext's own, kept as before;
- `sk-` (inside `task-notification`) and `token` (`context_tokens`,
  `subagent_tokens`, a command that prints the word `r4`): not credentials.

| Recording | What it shows |
| --- | --- |
| `workflow-reviewers-one-then-one-then-two.ndjson` | 97 lines, 1 session. A brief is written first (lines 7 and 8: `treecontext_insert`, `kind` `brief`, `run` `login-rework`, `key` `login-form`, `brief_for` `reviewer`, `checkpointer` `reviewer`; the response has no `checkpoint` block, `writer` `main`, `writer_src` `self`). Then three `Workflow` launches, each answered by a notification: **1.** `wreviewone` (13, 14; notification 38): three subagents, one `reviewer` (`SubagentStart` 16) and two `workflow-subagent` (15, 18). **2.** `wreviewtwo` (44 to 48; notification 61): one `reviewer` (47). **3.** `wreviewthree` (65 to 70; notification 92): two `reviewer` (68, 69). Each reviewer calls `ToolSearch` then `treecontext_insert` (`kind` `checkpoint`, `run` `login-rework`, `key` `login-form`) and then `echo r<n>` before it stops: four checkpoints in all, answered with numbers 1 (reviewer 1, line 32; `writer_candidates` the reviewer and the default subagent still running), 2 (reviewer 2, 56; one candidate), 3 (reviewer 4, 81; two candidates) and 4 (reviewer 3, 87; one candidate). Every answer says `writer` `main`, `writer_src` `concurrent` and `supersedes` empty with `supersedes_src` `pending`: the later checkpoints under the key do not name the earlier ones. The agent type is on every event of a reviewer, `PreToolUse` included. Three untyped `SubagentStop` (53, 76, 96); the `Stop` after each launch (26, 50, 72) lists that launch's workflow as `running`; `SessionEnd` `prompt_input_exit` at 97. The first two launches repeat the situation of `workflow-reviewers-under-a-brief` (an earlier recording, another session); the third launch is new. |
| `workflow-3-subagents-second-starts-1-worker.ndjson` | 52 lines, 2 sessions (main `cd4383ef`, 40 lines; one worker, `e276901e`, 12 lines). A workflow of 3 `workflow-subagent` (`SubagentStart` 10, 13, 14), of which only the second (label `a2`, `aea551e7`) runs a worker, with the Bash call `treecontext run --run login-rework --role builder --key login-form --parent "$CLAUDE_CODE_SESSION_ID" --prompt-file worker-task.md -- claude -p ...` (`PreToolUse` 28, `PostToolUse` 41, `PostToolBatch` 42); the other two run `echo a1` and `echo a3`. The main agent read `worker-task.md` with `Read` before launching (4 to 7), which the script did not ask for. The worker is a session of its own (lines 29 to 40: `InstructionsLoaded`, `SessionStart` `startup`, `UserPromptSubmit` with treecontext's framing and the spawner's prompt, `ToolSearch`, one `treecontext_insert`, `Stop`, `SessionEnd` `other`), with no `agent_id`, no `agent_type` and no link to the workflow or to the subagent. Its checkpoint is number 1 under `login-form` on `login-rework`, `writer` `builder`, `writer_src` `declared`, `supersedes` empty from the store. It starts and ends inside the subagent's Bash call. After the notification (44) the main agent read the run's journal with `cat` (45, 46). Untyped `SubagentStop` 26 and 51; `SessionEnd` `prompt_input_exit` 52. |
| `workflow-3-subagents-second-starts-2-workers.ndjson` | 67 lines, 3 sessions (main `c919f245`, 43 lines; workers `b49bf539` and `e2d427ab`, 12 lines each). The same, but the second subagent (`a2`, `ade44cef`) is told to make the `treecontext run` call twice, each as its own call and the second only after the first finished. It first read `worker-task.md` (28 to 30), then `PreToolUse` 31 and `PostToolUse` 44 for the first call, `PreToolUse` 46 and `PostToolUse` 59 for the second: the first worker session (lines 32 to 43) ends before the second call begins, and the second (47 to 58) is a separate session. The main agent first ran `cat worker-task.md && ... command -v treecontext ...` itself (4 to 7). Each worker inserts one checkpoint: number 1 (39) and number 2 (54), the second with `supersedes` naming the first (`supersedes_src` `store`); the second worker's framed prompt (49) quotes checkpoint number 1's text and its time. The run record counts 3 tool calls for `a2`. Untyped `SubagentStop` 26 and 66; `SessionEnd` `prompt_input_exit` 67. |

### Three more 2.1.330 recordings: `/branch` then an exit or a `/clear`, and a `/fork` copy that takes a turn

Three further interactive recordings of the same day and client (Claude Code
2.1.330, `claude --model haiku --permission-mode bypassPermissions` in a fresh
probe directory, the owner's configuration and the treecontext MCP server and
hooks loaded). The workflow is the one of the `/branch` recordings above
(`wfork`: `fast` runs `echo quick`; `slow1` and `slow2` each run
`sh pause.sh <seconds>`, 90 here and 240 in the `/fork` one), and the model
read `pause.sh` before or during it in two of the three. Each recording is the
dump files in name order, one payload per line, no event dropped or reordered.
This set was recorded with a newer dump hook that writes, beside each event, a
second small file about the hook's own process (its parent processes and, at a
session start, whether the session's transcript file already existed and whose
rows it held). Those files are not events and are not committed; four facts
read from them are stated below. Scrubbed with the same six substitutions in the
same order as the sets above. Counts, in the order of the table below: the
client's folder name 63, 126 and 86; the scratch directory 36, 59 and 37; the
configuration directory 36, 73 and 50; the home directory 0, 2 and 0 (the two
are the store path inside the `treecontext_status` answer of the second
recording, lines 37 and 38, now `/home/dev/.treecontext/stores/<name>/treecontext.db`);
the user name as a whole word nothing further. The sixth (the sign-in notice)
found nothing: no worker ran. The scrub changed no event name, key order or
line count. Run files are committed under `run-files/<recording>/<session>/`: the
journal of each workflow run, and the run record where a session saw the run
finish (the first recording has a journal only, as the exit recordings do; the
second has its journal under the original's folder and its run record under the
third session's; the third has both under the original's), scrubbed the same
way (the run records held the folder name and the configuration directory once
each, and in the second one the scratch directory once, in a tool summary).

Read and scanned, every line of every recording and run file, including the
`treecontext_status` answer (a scratch store's name, path, counts and settings)
and the `treecontext_query` answer (four hits from the same scratch store: the
probe's own earlier prompt, reply, notification and Workflow call) in the second
recording, the main agent's remarks about them, and the `/fork` copy's reply in
the third. Nothing private was found. Kept, with the reason: the scratch store
name `rec5f-3b2b30`, its path (after the scrub) and its counts, as the earlier
sets keep the throwaway stores they name; the model's remark that the probe
directory holds untracked `.claude/`, `dump/`, `log-hook.sh` and `pause.sh`
(second recording, lines 49 and 51: the probe's own files); `sk-` (inside
`task-notification`) and `token` (`context_tokens`, `subagent_tokens`): not
credentials; ids, `/tmp/claude-1000/...` paths: as before.

Four facts read from the hook's own files (the process facts are about the
client's process tree, the transcript facts about the file the client keeps for
each session):

- In `terminal-branch-then-exit-with-subagents-running` and
  `terminal-branch-then-clear-with-subagents-running`, every session's hooks
  descend from one client process: the original, its branch and, in the second,
  the session the `/clear` started.
- In `terminal-fork-copy-takes-a-turn-then-stopped` the copy's hooks descend
  from a different client process than the original's. That fits a copy that was
  attached from a second terminal.
- At the start of a branch (the first two recordings) the transcript file already
  existed and already held the original's rows: 37 lines in the first, 33 in the
  second, a part of them marked with the original's session id. At the start of
  the third recording's session (the one the `/clear` started) the file existed
  with 2 lines and no row of another session.
- At the start of the `/fork` copy (the third recording) the transcript file
  existed with 2 lines and no row of the original. The row that names the
  original (a `derived-from` row with `via` `background`, line 8 of the finished
  transcript, line 5 of the committed projection
  `transcripts/fcdf3c67-2466-4a1e-809b-99ea6c9eeab7.jsonl`) is written after the
  start hook and before the copy's first prompt: that is the owner's reading of
  the finished transcript, not something a payload says.

| Recording | What it shows |
| --- | --- |
| `terminal-branch-then-exit-with-subagents-running.ndjson` | 28 lines, 2 sessions (the original `e72d1ec2`, 26 lines; the branch `d6af9808`, 2 lines). A workflow of 3 `workflow-subagent` (`SubagentStart` 9, 11, 12): `fast` finishes (`SubagentStop` 20); `slow1` and `slow2` are inside `sh pause.sh 90` (`PreToolUse` 21 and 25; `slow2` read `pause.sh` first, 22 to 24); the original's `Stop` (16) lists the workflow `running`. `/branch`: `SessionEnd` `resume` at 26, `SessionStart` `fork` at 27 under a new id, with the same `prompt_id` as the end (and `session_title` ending `(Branch)`, `seconds_since_last_response` 8, `context_tokens` 45645, no `InstructionsLoaded`). Then `SessionEnd` `prompt_input_exit` at 28, about six seconds after the branch started. Nothing follows: no `PostToolUse` or `SubagentStop` for the two carried subagents under either id, and no notification. The main agent read `pause.sh` first with `cat` (4 to 6). The run's journal holds only `fast`'s result; there is no run record (no session saw the run finish). No untyped `SubagentStop` in this recording. |
| `terminal-branch-then-clear-with-subagents-running.ndjson` | 52 lines, 3 sessions (the original `ef7d95fc`, 21 lines; the branch `ef004da1`, 2; the third `4db641ad`, 29). The same up to the branch: `SessionEnd` `resume` 21, `SessionStart` `fork` 22 (`seconds_since_last_response` 3, `context_tokens` 45125). Then `/clear` in the branch, about five seconds later: `SessionEnd` `clear` 23, `SessionStart` `clear` 24 under a third id (no `model`; its `session_title` still ends `(Branch)`). Under the third id arrive the two subagents' `PostToolUse` (25, 28), `PostToolBatch` (26, 29), `SubagentStop` (27, 30) and the notification (31, `completed`, result `["quick","slow1","slow2"]`, with the original's tool-use id and paths). Then an `InstructionsLoaded` (32) and three calls of the main agent's own: `ToolSearch` (33, 34), `treecontext_status` (36, 37: the scratch store `rec5f-3b2b30`, 11 nodes, no resume pointers) and `treecontext_query` (39, 40: four rows of the probe's own earlier turns, three under the original's session id and the notification under the third's), its orientation reply (42 to 51), and `SessionEnd` `prompt_input_exit` 52. The third session's `Stop` (51) lists no background task: the workflow had finished. The original's `Stop` (14) listed it `running`. The journal is under the original's folder (the `fast` result under the original's session id, the two slow ones' under the third's); the run record is under the third's. No untyped `SubagentStop`. |
| `terminal-fork-copy-takes-a-turn-then-stopped.ndjson` | 37 lines, 2 sessions (the original `598c6e4a`, 31 lines; the copy `fcdf3c67`, 6). A workflow with 240-second pauses (`SubagentStart` 6, 8, 9; `fast` stops at 15; `PreToolUse` 16, 17; the original's `Stop` 11 lists the workflow `running`). `/fork`: `SessionStart` `fork` at 18 under a new id (no `model`, `seconds_since_last_response` 6, `context_tokens` 45082); the original gets no `SessionEnd` and no pause in its own events. The copy takes one prompt, `say hello` (20), and answers that the background workflow is still running (21); its `Stop` (22) carries `background_tasks` as an empty list, while the original's workflow is still running. The copy ends with `SessionEnd` `other` at 23 (`claude stop`), 168 seconds before the original's subagents return. The original then gets the two subagents' `PostToolUse` (24, 26), `PostToolBatch` (25, 27), `SubagentStop` (28, 29) and the notification (30, `completed`), answers (31 to 33; the `Stop` at 33 lists no background task), takes a `say hello` (34 to 36) and ends `prompt_input_exit` (37). The run took 244 seconds. Journal and run record are both under the original's folder. No untyped `SubagentStop`. |

## 2.1.332 (recorded 2026-11-27, Linux)

Recordings made by a script typing at the client (D1223), not by the owner
at the keyboard: `drive/drive.py` and `drive/lib.py` start `claude --model
sonnet` (permission mode auto) in a fresh probe directory whose project
settings register a dump hook on every event name, type the prompts, and
leave each dump file as the client wrote it. Each recording's script is
`drive/scenarios/<name>.py`, named below. The main agent ran on Sonnet and
every workflow and Agent-tool subagent on haiku. The client's version, read
from its own transcripts (the `version` field), is `2.1.332` throughout. As
before, each `.ndjson` is the dump files in name order, one payload per line;
the `.probe` files the dump hook writes beside them are left out.

Scrubbed in this order, the same string for the same string throughout a
recording: the client's folder name for the probe directory becomes
`-probe-work`; the probe directory `/probe/work` (also where the client cut a
path short in a run record: a path beginning with the probe directory's
folder name); the client's configuration directory `/home/dev/.claude`; the
home directory `/home/dev`; the user name as a whole word `dev`. A search of
every committed file for the user name, the home directory, the machine name
and the probe directory's real name finds none of them. Read in full before
committing (D577): every prompt, every final and intermediate message, every
`tool_input` and `tool_response`, the `InstructionsLoaded` payloads (the path
`/home/dev/.claude/CLAUDE.md` and `memory_type` `User`; no text of the file),
and the run files. Nothing names a person or project material: the models'
text is the probes' own words (`no issues found`, `a1`, `(silence)`).
Free text the client's helper agents wrote after a turn (an untyped
`SubagentStop`, as in 2.1.330) is a few words about the probe.

Run files (`run-files/<recording>/<session>/subagents/workflows/<runId>/journal.jsonl`
and `.../workflows/<runId>.json`) are the client's own, scrubbed the same way;
the agents' transcripts and the saved scripts are left out. They are read as
files, never replayed.

New facts these recordings hold:

- **A workflow subagent hands its report back through `SubagentHandback`.**
  Most end so: a PostToolUse of `SubagentHandback` whose `tool_input.message`
  is the report, and a `SubagentStop` with no `last_assistant_message` (a
  few stops carry only closing words).
- **A subagent told to run a bare `sleep` is refused** (as in 2.1.330): no
  PreToolUse, no stop, no failure (`r10`).
- **A subagent of a custom type with `maxTurns` that reaches its limit sends
  no stop and no failure** (`r10`, `r11`).

| Recording | Script | What it shows |
| --- | --- | --- |
| `r1-zero-subagent-workflow.ndjson` | `r1-zero-subagent-workflow.py` | A workflow whose script starts no subagent: 0 SubagentStart, 0 workflow-subagent SubagentStop; the notification arrives in the launch's own turn. |
| `r2-identical-read-twice.ndjson` | `r2-identical-read-twice.py` | A workflow of 2, then one of 3, in two turns: `a1` makes Read, Bash echo, Read of the one file; the others one Read; the main agent reads the same file once per turn; every Read has the same input. |
| `r3-workflow-notes-twice.ndjson` | `r3-workflow-notes-twice.py` | A workflow of 1, then of 2: `a1` calls `treecontext_insert` "no issues found" twice (a 6 s pause between), `a2` once; the main agent inserts nothing. |
| `r4-agent-tool-notes.ndjson` | `r4-agent-tool-notes.py` | One turn with 1 Agent-tool subagent, one with 2; each inserts "no issues found" once; the main agent inserts it twice per turn after its subagents stop. |
| `r5-workflows-1-and-2-at-once.ndjson` | `r5-workflows-1-and-2-at-once.py` | Two Workflow calls in one message: A of 1 subagent (45 s pause), B of 2 quick ones; B's notification first. |
| `r6-two-workflows-identical-read.ndjson` | `r6-two-workflows-identical-read.py` | Workflows A (3) and B (2) in one message; `a1` and `b1` each Read the same file about a second apart. |
| `r7-nested-0-1-and-1-0.ndjson` | `r7-nested-0-1-and-1-0.py` | A workflow of 0 subagents running a saved workflow of 1, then one of 1 running one of 0. |
| `r8-nested-second-launch.ndjson` | `r8-nested-second-launch.py` | The same 2-outer, 3-inner script launched twice: two run ids, 10 starts. |
| `r9-four-calls-and-chapter.ndjson` | `r9-four-calls-and-chapter.py` | `a1`: 4 Bash calls, ends "2 files changed"; `a2`: inserts a chapter row then ends "CSRF token mismatch". |
| `r10-unstopped-plus-turn-limited.ndjson` | `r10-unstopped-plus-turn-limited.py` | Two workflows of 3: a final subagent, one refused a bare `sleep` (no call, no stop), one turn-limited (1 call, then 4 calls). |
| `r11-one-never-stops.ndjson` | `r11-one-never-stops.py` | A workflow of 3: two stop, `a2` (turn-limited) makes 1 call and never stops. |
| `r12-refused-mixes.ndjson` | `r12-refused-mixes.py` | A workflow of 1 refused by the model (`model_not_found`); a workflow of 4: final, schema-failed (no message), two refused. |
| `r13-resume-after-failure.ndjson` | `r13b-resume-after-failure-cap.py` | An Agent-tool subagent stopped by `max_output_tokens` (StopFailure), then resumed by SendMessage under the same agent id, making 1 call. |
| `r13-refused-explorer.ndjson` | `r13-resume-after-failure.py` | An Agent-tool subagent of the type `flaky` (its model does not exist), started in the background: a `StopFailure` `model_not_found` naming it, no stop and no call (line 7); the definition mended; the main agent's `SendMessage` to its id: a second `SubagentStart` and a second `StopFailure` `model_not_found`, again no call. The first way of the resume-after-failure recording: the client resumes it under the same id with its original model. Typed by a script, as every recording here. |
| `skip-orientation.ndjson` | `fx16-skip-orientation.py` | 56 payloads, 2 sessions typed by a script, with this build installed in a scratch home. Session 1 (lines 0 to 14): the main agent inserts two resume pointers ("Next: add a lockout after five failed logins", "Next: write a test for an empty user name", `next_session` true, `kind` `plan`), then `/clear`. Session 2 (from line 15): a workflow `plaintasks` of three default `workflow-subagent` with plain prompts and no treecontext line, `reader` (Read `src/auth.ts`), `counter` (Bash `wc -l src/auth.ts`) and `lister` (Bash `ls`), each one working call and then `SubagentHandback`; none calls the status, export or query tool, and the main agent makes no orientation call either. 1 task notification. |
| `stalled-and-no-summary.ndjson` | `stalled-and-no-summary.py` | 49 payloads, 1 session (`f0f60671`), one workflow `wstallnone` (run `wf_56bccf12-a78`) of 3, labels `a1`, `a2`, `a3`, a Sonnet main session. `a1` hands back "no issues found" and stops. `a2` (schema `text` of 3000 to 3001 letters) runs 4 Bash commands (`echo one` to `echo four`), then makes 5 `StructuredOutput` calls that the schema refuses (`PostToolUseFailure`) and stops with no `last_assistant_message`. `a3` (`stallMs` 300) stalls on all 6 attempts the client allows (the first and 5 restarts, 6 agent ids sharing the label and key `a3`): each has a `SubagentStart` and nothing else, no call, no stop, no failure. 1 task notification, result `["no issues found",null,null]`. Beside it, `run-files/stalled-and-no-summary/f0f60671-.../`: the run record `workflows/wf_56bccf12-a78.json` (its log names the 5 restarts) and `subagents/workflows/wf_56bccf12-a78/journal.jsonl`. |
| `r14-one-subagent-beside-main.ndjson` | `r14-one-subagent-beside-main.py` | A workflow of 1 (one call, a 14 s pause) while the main agent makes 3 Bash calls. |
| `r-legs.ndjson` | `r-legs.py` | Three briefs (general-purpose, reviewer, builder; run `login-rework`); an Agent-tool reviewer returns in the turn, an Agent-tool builder after it, a workflow subagent; each writes a checkpoint. |
| `r-mix.ndjson` | `r-mix.py` | One workflow of 3 after a brief for `reviewer` (run `login-rework`, key `login-form`): `s1` (a `reviewer`) runs `treecontext run` (a worker session of its own, the second session id) and writes a checkpoint, then ends `s1`; `s2` (default) ends `s2`; `s3` (type `limited1`, `maxTurns` 1) makes 1 call and sends no stop. The result is `["s1","s2",""]`. Starts: reviewer, workflow-subagent, limited1; stops: reviewer and workflow-subagent only. The store name the worker printed (`work-3d6280`) had the probe folder's name in it: scrubbed to `work` like the folder. |
| `r-search.ndjson` | `r-search.py` | 182 payloads, 3 sessions (`7b47ee8e`, lines 0 to 107; `8c17da8b` after a `/clear`, 108 to 131; `316789db` in a git worktree whose `cwd` ends `/.claude/worktrees/wt1`, 132 to 181, one client dump). Session 1: the main agent inserts a plan note (`next_session` true, `kind` `plan`, "Plan: trace the CSRF token mismatch in the login form and report it"); a workflow `wsearch` of 3 default `workflow-subagent` (`a1`, `a2`, `a3`) each runs `sh pause.sh 14` then calls `treecontext_query` "CSRF token mismatch"; the main agent's `Stop` (18) comes before the three searches (38, 40, 47) and it makes no call between; an Agent-tool `general-purpose` subagent then calls the same query (72) and returns `tester`; a workflow `wrev1` whose `reviewer` inserts a checkpoint (96, run `wrev`, key `review`). Session 2: a workflow `wrev2` whose `reviewer` queries "reviewer 1 checked the login form" (121). Session 3 (the worktree): the main agent queries (138), an Agent-tool `general-purpose` subagent queries (152), a `workflow-subagent` of a workflow `wsearchwt` queries (171). 4 task notifications. Where the client cut a path short, the visible beginning reads `/home/dev/.claude…`. |
| `r-search-2.ndjson` | `r-search-2.py` | 125 payloads, 2 sessions (`778922f6`, lines 0 to 90; `f804ea8d` in a git worktree whose `cwd` ends `/.claude/worktrees/wt1`, 91 to 124, one client dump). Session 1: the main agent inserts a plan note ("Plan: trace the CSRF token mismatch in the login form and report it", `next_session` true, `kind` `plan`); an earlier workflow `wearlier` (run `wf_79b2b531-55f`) of 2 default `workflow-subagent` (`e1`, `e2`), each running `echo "CSRF token mismatch"` in Bash, both stopped and its result in before the next launch; the searched workflow `wsearched` (run `wf_4156f897-0d5`) of 3 (`b1`, `b2`, `b3`), each echoing the phrase before its one `treecontext_query` "CSRF token mismatch" (61, 78, 80), `b1` handing back "CSRF token mismatch seen." and stopping before `b2` and `b3` search. Session 2 (the worktree): the main agent starts a background Agent-tool subagent of type `tester` that echoes the phrase and pauses; after the tester's echo the main agent queries (108) while the tester works. 2 task notifications. Beside it, `r-search-2.mcp-requests.jsonl`: every request the client sent the MCP server, one line each (`t`, the server's `cwd`, the request), made by a pass-through proxy (`drive/probe/mcp-tee-proxy.py`) in front of the installed server; each `request` is the raw request as the client sent it, parsed from the proxy's string, and the proxy's own `proxy_pid` field is dropped; each `tools/call` carries `_meta` `claudecode/toolUseId`. |
| `live-caller.ndjson` | `fx16-live-caller.py` | 58 payloads, one session (`0407154c`), made with THIS build installed in a scratch home (the first run of the PreToolUse call-record hook on a real client): the main agent starts workflow `livecaller` (run `wf_19ab0cf7-12f`) of 2 default `workflow-subagent` (`a8de38b9...`, label one; `a08ca660...`, label two), each inserting one note ("alpha note from one about the quokka", "beta note from two about the narwhal"), pausing 20 s, then querying its own word and the other's; the main agent's one query ("note from") comes after both inserts and while both subagents pause. Seven treecontext calls, each with its PreToolUse and PostToolUse. Beside it, `live-caller.mcp-requests.jsonl`: the 11 requests the client sent the server through the pass-through proxy (`t`, the server's `cwd`, the `request` as the client sent it; the proxy's `proxy_pid` dropped), the 7 `tools/call` among them each carrying `_meta` `claudecode/toolUseId` equal to its PreToolUse's `tool_use_id`. The PostToolUse `tool_response` of each call is the reply the recorded run's server gave. Scrubbed as the others are: the scratch project reads `/probe/work`, the scratch home `/home/dev` (so a path the recording's client wrote is a little shorter than it was, and a preview's count of characters, "full content N chars", counts the recorded run's longer paths). |
| `r-search-3.ndjson` | `r-search-3.py` | 152 payloads, 2 sessions (`62cb38ad`, lines 0 to 95; `6029aecd` in a git worktree whose `cwd` ends `/.claude/worktrees/wt1`, 96 to 151, one client dump), a Sonnet main session, every hook event incl. PreToolUse. Session 1 (main checkout): the main agent inserts a plan note ("Plan: review the auth code and report it", `next_session` true, `kind` `plan`; no search phrase in it); the search phrase `amber gasket mismatch` is only in a file in the project, `phrase.txt`, which no script, prompt or plan holds; an earlier workflow `wearlier` (run `wf_e9d7bf8e-d71`) of 2 default subagents (`a7f88b23...`, `a071bad7...`) that each Read the file and echo the phrase in Bash, both stopped before the next launch; the workflow `wreviewers` (run `wf_2b062346-003`) of 3 default subagents (`a5b1ccef...`, `abcf91b5...`, `a05593b8...`) that each Read the file and then call `treecontext_query` with the phrase they read (lines 70, 72 and 73). Session 2 (the worktree): the main agent inserts a plan note ("Plan: trace the CSRF token mismatch in the login form and report it"), then launches the workflow `wlive` (run `wf_688d14af-72c`) of 3 default subagents (`ac87eaa8...`, `aa009ff9...`, `a579797f...`) that each echo "CSRF token mismatch"; the first hands back "CSRF token mismatch seen." and stops, the other two pause 75 s; after all three echoes and the first's stop, and while the other two still work, the worktree's main agent calls `treecontext_query` "CSRF token mismatch" (line 129). 2 task notifications. Beside it, `r-search-3.mcp-requests.jsonl`: the 14 requests the client sent the MCP server through the pass-through proxy (as `r-search-2.mcp-requests.jsonl`: `t`, the server's `cwd`, the `request`; the proxy's `proxy_pid` dropped), each `tools/call` carrying `_meta` `claudecode/toolUseId` equal to its PreToolUse's `tool_use_id`. The recording was made with the owner's installed treecontext server (older than this build), so the replies in its PostToolUse payloads are that server's, not this build's. Scrubbed as the others are (`/probe/work`, `/home/dev`, the account's config folder read `/home/dev/.claude`). |
| `r-search-4.ndjson` | `r-search-4.py` | 85 payloads, 1 session (`4301e7a8`, in a git worktree whose `cwd` ends `/.claude/worktrees/wt1`), a Sonnet main session, every hook event incl. PreToolUse. The main agent inserts a plan note ("Plan: trace the login form bug and report it", `next_session` true, `kind` `plan`; the search phrase is not in it), then launches the workflow `wlive` (run `wf_4abafadf-9b8`) of 3 default subagents: `ac6bfd1d...` echoes `CSRF token mismatch` in Bash, hands back "CSRF token mismatch seen." and stops (line 30); `aa981167...` runs `sh pause.sh 110` first, then Reads `phrase.txt` (a file in the worktree that holds the phrase; line 70) and calls `treecontext_query` with the phrase (line 73), handing back "w2"; `a42acd32...` pauses and hands back "w3" (stops at 72). After the first one's stop and while the other two work, the main agent calls `treecontext_query` "CSRF token mismatch" (line 32); then it starts a tester with the Agent tool (general-purpose, Haiku, `a45e8425...`), which calls `treecontext_query` with the same phrase (line 49) and hands back "tested" (its report reaches the main agent as an `<agent-message>` prompt, line 54); the workflow's task notification is the last prompt (line 80). Beside it, `r-search-4.mcp-requests.jsonl`: the 8 requests the client sent the MCP server through the pass-through proxy (as `r-search-3.mcp-requests.jsonl`), each `tools/call` carrying `_meta` `claudecode/toolUseId` equal to its PreToolUse's `tool_use_id`. The recording was made with the owner's installed treecontext server (older than this build), which gave the subagents breadcrumbs and the count line too, so the replies in its PostToolUse payloads are that server's, not this build's. Scrubbed as the others are (`/probe/work`, `/home/dev`, the account's config folder read `/home/dev/.claude`). |
| `sidecall-compact.ndjson` | `sidecall-compact.py` | 32 payloads, 1 session (`b841a8e3`), a Haiku main session, made 2026-11-29 to catalogue the client's own side calls. Turn 1 reads `src/auth.ts` and answers (`Stop` 13); an untyped `SubagentStop` with no text follows (14, a prompt suggestion that said nothing). `/compact` typed: `PreCompact` `manual` (15), the summarizer's own untyped `SubagentStop` (16, its `last_assistant_message` the summary, 2638 characters, beginning `<analysis>`), `SessionStart` `compact` (17), `PostCompact` `manual` (18, its `compact_summary` the same text as line 16's). A turn "after" (19 to 22); `/compact keep only the name of the file that was read` typed: `PreCompact` `manual` with those `custom_instructions` (23), the summarizer's stop (24, 1738 characters), `SessionStart` `compact` (25), `PostCompact` (26, the same text). A turn "done" (27 to 30), `SessionEnd` `prompt_input_exit` (31). Every untyped stop has an agent id no `SubagentStart` named. |
| `sidecall-auto.ndjson` | `sidecall-auto.py` (its second run; the script sets `CLAUDE_CODE_AUTO_COMPACT_WINDOW=60000`) | 39 payloads, 1 session (`45db9420`), a Haiku main session. Turn 1 reads `src/auth.ts` (`Stop` 12), an untyped `SubagentStop` with no text (13). Turn 2 asks to read the 900-line `src/big.ts` fully: two `Read` calls (15 to 20), and mid-turn an AUTOMATIC compaction: `PreCompact` `auto` (22, the running turn's prompt id), the summarizer's untyped stop (23, 5300 characters), `SessionStart` `compact` (24), `PostCompact` `auto` (25, its `compact_summary` the same text), then the turn ends (`Stop` 29). Turns "three" and "four", each followed by a prompt suggestion's untyped stop with text: "read src/big.ts again" (33) and "Stay silent." (37). `SessionEnd` `prompt_input_exit` (38). The summary says, in the model's words, that the CLAUDE.md it worked under covers machine load and test runs (no more of it). |
| `sidecall-others.ndjson` | `sidecall-others.py` | 19 payloads, 1 session (`26398369`), a Haiku main session. Turn 1 reads `src/auth.ts` (`Stop` 12), an untyped stop with no text (13). `/btw what is two plus two?` typed: an untyped `SubagentStop` whose text is the side answer "Four." (14, a prompt id no `UserPromptSubmit` carried). `/recap` typed: an untyped stop whose text is the synopsis "You asked what `login` in src/auth.ts returns, ..." (15). `/rename`, `/context` and `/cost` sent no event of a hook; a `ConfigChange` (16), a `Notification` `idle_prompt` (17), `SessionEnd` `other` (18). |

The continuity recordings of this set, made and scrubbed the same way (the
slash commands `/compact` and `/clear` typed by the script as a developer
would; the compaction summary the client's summarizer wrote was read in full).
No run files are committed for these three: no scenario bound to them reads
the client's run files.

| Recording | What it shows |
| --- | --- |
| `compact-during-workflow.ndjson` | Script `compact-during-workflow.py`. 43 lines, 1 session. A workflow of 3 `workflow-subagent` (`SubagentStart` 5, 7, 8): `fast` ends (`SubagentStop` 20, its hand-back `quick`); `slow1` and `slow2` are inside `sh pause.sh 70` (`PreToolUse` 15, 16). `/compact` typed: an untyped helper's `SubagentStop` (`agent_type` `""`, message `/compact`, line 12, before the compaction), `PreCompact` (`trigger` `manual`, 21), the summarizer's own `SubagentStop` (`agent_type` `""`, the report, 22), `SessionStart` `source` `compact` (23), `PostCompact` (24, its `compact_summary` the same text as line 22's message). The two slow subagents then stop (29, 33), the notification arrives (34), `Stop` (41). |
| `clear-then-stop.ndjson` | Script `clear-then-stop.py`. 31 lines, 2 sessions (S1 `ea80606d`, lines 0 to 18; S2 `e543d66b`, 19 to 30). A workflow of 3 `workflow-subagent` (`SubagentStart` 5, 7, 8): `fast` ends (`SubagentStop` 16, hand-back `quick`); `slow1` and `slow2` are inside `sh pause.sh 90` (`PreToolUse` 15, 17). `/clear` typed: an untyped helper's `SubagentStop` (`agent_type` `""`, message `/clear`, 13), `SessionEnd` `clear` (18), `SessionStart` `clear` (19) under a new session id. In S2 the main agent is told to call `TaskStop` with the workflow's task id: `ToolSearch` (22 to 24), `PreToolUse` `TaskStop` (25), `PostToolUse` (26, `task_type` `local_workflow`, "Successfully stopped task"), the turn's `Stop` (29) listing no background task. No notification arrives, no event follows for `slow1` and `slow2`, and `SessionEnd` `prompt_input_exit` (30). |
| `stop-turn-relaunch.ndjson` | Script `stop-turn-relaunch.py` (its fourth try; the Workflow tool refused the relaunch's first `scriptPath`, which must be a file in the working directory). 55 lines, 1 session. A workflow of 3 `workflow-subagent` (`SubagentStart` 5, 7, 8): `fast` ends (`SubagentStop` 20, hand-back `quick`); `slow1` and `slow2` are inside `sh pause.sh 25` (`PreToolUse` 15, 16). The main agent's `TaskStop` with the task id (`PreToolUse` 25, `PostToolUse` 26), then its turn's `Stop` (29) lists no background task: a turn ended after the stop. In a turn of its own the main agent calls `Workflow` with `scriptPath` and `resumeFromRunId` (`PreToolUse` 32, `PostToolUse` 33): the answer carries the same `runId` and a new `taskId` (`async_launched`); two `SubagentStart` (34, 35) for the two that had not finished, `Stop` (38) listing the new task; the relaunched subagents hand back a refusal (they have no `Workflow` tool: their words, not the run's), their stops (50, 52), the notification (53, the relaunch's task) and `SessionEnd` `prompt_input_exit` (54). |

The fork and /clear recordings of this set, made and scrubbed the same way
(`/clear`, `/branch` and `/exit` typed by the script at the moments it waits
for; where the client's own shortening of a long path cut the configuration
directory short, the visible beginning reads `/home/dev/.claude…`):

| Recording | What it shows |
| --- | --- |
| `clear-then-branch-with-workflow-running.ndjson` | 40 lines, 3 sessions (the original `e5732a7f`, 19 lines; the session the `/clear` started `c510ad55`, 2; the branch `f5fac541`, 19). Script `drive/scenarios/r-clear-branch.py`. A workflow of 3 (`fast`, `slow1`, `slow2`; `SubagentStart` 6, 8, 9); `fast` stops at 18; `slow1` and `slow2` are inside `sh pause.sh 75` (`PreToolUse` 16, 17) when `/clear` is typed: `SessionEnd` `clear` 19, `SessionStart` `clear` 20. `/branch` is then typed in the new session: `SessionEnd` `resume` 21 for `c510ad55`, `SessionStart` `fork` 22 for `f5fac541`, the same prompt id on both, the session title ending `(Branch)`. The two slow subagents' calls return (23, 25), they hand back and stop (31, 34) and the notification arrives (35), all under the branch's session id; the branch ends `prompt_input_exit` (40). One client process for the three sessions (the dump hook's process facts). No untyped `SubagentStop` after the `/clear`. |
| `fork-session-copy-exit-while-workflow-running.ndjson` | 45 lines, 2 sessions (the original `d3033d7e`, 42 lines; the copy `ce8cbfaf`, 3). Script `drive/scenarios/r-copy-exit.py`. A workflow of 3 (`SubagentStart` 6, 8, 9); `fast` stops at 23; `slow1` and `slow2` are inside `sh pause.sh 120` (`PreToolUse` 16, 24) when a copy is made from a second terminal with `claude --resume <original> --fork-session`: `SessionStart` `fork` 25 (no prompt id), `InstructionsLoaded` 26, and `/exit` typed in it: `SessionEnd` `prompt_input_exit` 27, while the original's two subagents are still inside their calls. Their calls return (28, 31), they stop (30, 36) and the notification arrives (37) under the original's session id; the original ends `prompt_input_exit` (45). The copy's transcript is committed as a projection (below). The copy is made by `--fork-session`, not by `/fork`: the client's own `derived-from` row says `via` `fork`. A first try, `/fork` typed and the copy attached from a second terminal with `claude attach`, did not record a `SessionEnd` for the copy at all (the client detached to its agent list) and is not committed. |

`transcripts/ce8cbfaf-d7c8-4df5-8999-fdd486d77994.jsonl` is the reduced
projection of the client's own transcript file of the copy, made as the
projections of 2.1.330 are (the keys `type`, `sessionId`, `session_id`,
`requestSessionId`, `uuid`, `parentUuid` and `timestamp` of each row; of a
`derived-from` row `type`, `v`, `sessionId` and, of each entry of `sessions`,
`type`, `id` and `via`; the rows of type `ai-title`, `agent-name` and
`session-owner` dropped; nothing added or reordered). Its provenance row names
the original with `via` `fork`.

`logout-with-workflow.ndjson` (script `drive/scenarios/logout-with-workflow.py`,
typed by a script as the others of this section are, D1223; made on another
account than the other recordings, the one the owner allowed to be logged out).
22 lines, 1 session (`ad0ac93d`). A workflow of 3 `workflow-subagent`
(`SubagentStart` 5, 7, 8): `fast` ends (`SubagentStop` 20, hand-back `quick`);
`slow1` and `slow2` are inside `sh pause.sh 60` (`PreToolUse` 15, 16) when
`/logout` is typed: an untyped helper's `SubagentStop` (14, message `/logout`),
then `SessionEnd` with `reason` `logout` (21), the last line. The client exits;
in the 75 s the script waited after it no event arrived: no stop for `slow1` or
`slow2`, no task notification. Scrubbed as above (the account's configuration
directory reads `/home/dev/.claude`); the prompt, the main agent's closing
message and the tool payloads were read in full: the probe's own words only.

`stuck-runs-chain.ndjson` (script `drive/scenarios/stuck-runs-chain.py`, typed
by a script as the others of this section are, D1223). 70 lines, 3 sessions of
one chain: `eb32f04b` (lines 0 to 23), `60c4cac6` (24 to 67) and `5cfc4ca3`
(68, 69). Session 1 starts 2 workflow runs in one message (`wstuck1`
`wf_5e0a4bed-82c`, `wstuck2` `wf_80e03ab6-705`, one `workflow-subagent` each,
inside `sh pause.sh 130`); `/clear` (`SessionEnd` 23, `SessionStart` 24). Session 2
starts 5 more in one message (`wstuck3` to `wstuck7`, `sh pause.sh 110`);
`/clear` (`SessionEnd` 67, `SessionStart` 68). Every one of the 7 subagents is
inside its pause at each `/clear`: 7 `SubagentStart`, no workflow-subagent
`SubagentStop`, no task notification, so 2 runs are open at the first `/clear`
and 7 at the second. The third session ends with reason `other` (the `/exit`
typed after the `/clear`). Scrubbed as above (the account's configuration
directory reads `/home/dev/.claude`, the probe folder `/probe/work`); the two
prompts, the two closing messages, the untyped helper's `SubagentStop` (message
`check on the two workflows`) and every tool payload were read in full: the
probe's own words only. No run files are committed: no scenario bound to it
reads the client's run files.

`agent-alone-across-clear.ndjson` (script `drive/scenarios/agent-alone-across-clear.py`,
typed by a script as the others of this section are, D1223; made on another
account, with the main agent on Haiku). 42 lines, 2 sessions: `fc203d80`
(lines 0 to 11) and `28bdd686` (12 to 41). No workflow anywhere. The main
agent starts ONE background Agent-tool subagent (`general-purpose`,
`a8356f4e44c6977be`: `PreToolUse` `Agent` 3, `SubagentStart` 4, the launch's
`PostToolUse` 5 with `isAsync` true); the turn's `Stop` (8) lists it
`running`; an untyped helper's `SubagentStop` (9, message `wait for agentdone`);
the subagent's `PreToolUse` `Bash` `sh pause.sh 45` (10). `/clear` typed:
`SessionEnd` `clear` (11), `SessionStart` `clear` (12) under the new id. Every
later event of the subagent carries the NEW id: its `PostToolUse` `Bash` (13),
a first `SubagentStop` (15, `stop_hook_active` false, `last_assistant_message`
the literal text `SubagentHandback({message: "agentdone"})`), the hand-back's
`PreToolUse` and `PostToolUse` (16, 17), its report as an `<agent-message>`
prompt (18), and a second `SubagentStop` (21, `stop_hook_active` true, no
`last_assistant_message`). The main then oriented by itself (the treecontext
tools of the account's own install, 22 to 31; their replies read the probe's
own store), answered one short prompt (37) and `/exit` ended it (`SessionEnd`
`prompt_input_exit`, 41). Two more untyped helpers stop in the new session (36,
40). Scrubbed as above (the account's configuration directory and its home,
where its treecontext store lives, read `/home/dev/.claude` and `/home/dev`, the
probe folder `/probe/work`; the store name in the two `treecontext_status` replies
(lines 27 and 28), which had the probe folder's name in it, reads `work-5946aa`,
the name scrubbed as `r-mix`'s was); the prompts, every message, the hand-back and every
tool payload, the treecontext replies included, were read in full: the probe's
own words only.

`agent-foreground-interrupted-clear-2.ndjson` (script
`drive/scenarios/agent-foreground-interrupted-clear.py`, its second try, typed
by a script as the others of this section are, D1223; the main agent and the
subagent on Haiku). 36 lines, 2 sessions: `d85cc2e9` (lines 0 to 9) and
`32d2f01e` (10 to 35). No workflow anywhere. The main agent starts ONE
Agent-tool subagent with no background flag (`general-purpose`,
`a96841472f3073bef`: `PreToolUse` `Agent` 3, `SubagentStart` 4, the launch's
`PostToolUse` 5 with `status` `async_launched`), whose `PreToolUse` `Bash` `sh
pause.sh 90` is 7; the main then runs its own `sh pause.sh 150` (8), which Esc
interrupted: that call has no `PostToolUse` and the turn no `Stop`, and the
interrupt sends no event. `/clear` typed: `SessionEnd` `clear` (9),
`SessionStart` `clear` (10). Every later event of the subagent carries the NEW
id: its `PostToolUse` `Bash` (11), a first `SubagentStop` (13, `stop_hook_active`
false, `last_assistant_message` `agentdone`), the hand-back's `PreToolUse` and
`PostToolUse` (14, 15, `message` `agentdone`: the same words as that stop's), its
report as an `<agent-message>` prompt (16), and a second `SubagentStop` (19,
`stop_hook_active` true, no `last_assistant_message`). The main then oriented by
itself (a `ToolSearch` and `treecontext_status` of the account's own install, 20 to 25), answered
one short prompt (31) and `/exit` ended it (`SessionEnd` `prompt_input_exit`,
35). Two untyped helpers stop in the new session (30, 34). Scrubbed as above
(the account's configuration directory and its home, where its treecontext
store lives, read `/home/dev/.claude` and `/home/dev`, the probe folder
`/probe/work`; the store name in the `treecontext_status` reply (lines 24 and
25), which had the probe folder's name in it, reads `work-80ae68`, the name
scrubbed as `r-mix`'s was); the prompts, every message, the hand-back and every
tool payload, the treecontext reply included, were read in full: the probe's
own words only.

Three more recordings of this set, typed by a script (D1223: the real terminal
client on a real terminal, its prompts pasted by a program that waits on the
hook payloads between steps; nothing in a payload is written or edited by
hand), ingested by `ingest.py` (the dump files in name order, one payload per
line, the home path, the account name and the probe folder scrubbed as above)
and, for the run files, `ingest_runfiles.py` (the client's `journal.jsonl` and
run record of each run, scrubbed the same way):

| Recording | Script | What it shows |
| --- | --- | --- |
| `r-mix-summary.ndjson` | `drive/scenarios/r-mix-summary.py` | `r-mix` again, with the one change that `s1` (a `reviewer` under the brief of run `login-rework`, key `login-form`) hands back "login checked", unlike its label. 50 lines, 2 sessions (the main session, and the worker `s1` starts with `treecontext run`). `s1` runs the worker, writes its checkpoint, then hands back through `SubagentHandback {"message": "login checked"}`; its `SubagentStop` carries NO `last_assistant_message` (`s2`'s carries `s2`): the words are in the hand-back's `PreToolUse` and `PostToolUse` and in the run's `journal.jsonl` result. `s3` (type `limited1`) makes 1 call and sends no stop. Run files under `run-files/r-mix-summary/`. |
| `r-legs-gp.ndjson` | `drive/scenarios/r-legs-gp.py` | `r-legs` with one more Agent-tool subagent, a `general-purpose` one, under the brief `{run login-rework, key gp}`. 91 lines, 1 session. Four starts: the Agent tool's `general-purpose` (line 22), a `reviewer` (24) and a `builder` (25), then the workflow's `general-purpose` (41, label `g1`). All three Agent calls answer `async_launched`; the `general-purpose` and the `reviewer` return inside the main turn (`<agent-message>`, lines 68 and 69), the `builder` (a 30 s pause) after the main agent's `Stop` (72), its `<agent-message>` at 84. Four checkpoint inserts, one by each subagent. One workflow notification (70). Run files under `run-files/r-legs-gp/`. |
| `stuck-runs-turns.ndjson` | `drive/scenarios/stuck-runs-turns.py` | Seven workflows of one subagent each, every one launched in a turn of its own (one `Workflow` call to a message), each subagent inside `sh pause.sh 300`; so between one launch and the next there is exactly one `SubagentStart`. 71 lines, 3 sessions (startup, then two `/clear`): 2 runs open at the first `/clear`, 7 at the second; no subagent stop and no notification before either; the last session ended by the terminal's kill (`SessionEnd` `other`). Run files under `run-files/stuck-runs-turns/` (seven `journal.jsonl`, each `launched` and `started` with the agent id and label `wturn1` to `wturn7`). |

Read in full before they were committed: every prompt the script pasted, every
subagent prompt and report (`login checked`, `s2`, `gpa`, `rev`, `bld`, `g1`,
the builder's report of its steps), the worker's framing prompt and its output,
every `tool_input`, `tool_response` and `last_assistant_message`, the run
records and the journals. Nothing names a person, a machine or project
material: the probes' own words only. The scripts' folder was `rec-b6-*` and
reads `work` in the one store name the worker printed (`work-f7fefb`).
`headless-remark-reply.ndjson` (script `drive/scenarios/headless-remark-reply.py`,
typed by a script as the others of this section are, D1223; the one session
here that ran headless, `claude -p --model haiku --permission-mode
bypassPermissions`, no terminal). 23 lines, 1 session (`e269fcfd`). A workflow
`wremark` of 1 `workflow-subagent` (`SubagentStart` 11) labeled `a1`, with a
schema `{verdict}`: the subagent wrote the text "checking the login form."
and then, as its last act, called `StructuredOutput` with `verdict` "CSRF token
mismatch" (`PreToolUse` 13, `PostToolUse` 14); its `SubagentStop` (18) carries
no `last_assistant_message`, so the remark is in no hook event, only in the
subagent's own transcript; the notification arrives (19) after the stop. The
client returned after 14 s and the notification was still delivered and
dumped. Scrubbed as above; the prompt, the closing messages and every tool
payload were read in full: the probe's own words only (the status tool's reply
names the probe store `work-f2fbbc`, the probe folder's name scrubbed to
`work`).

Beside it, `run-files/headless-remark-reply/e269fcfd-.../`: the run record
`workflows/wf_7a1c0cae-e8b.json` and `subagents/workflows/wf_7a1c0cae-e8b/journal.jsonl`
as the others are, and the subagent's transcript
`subagents/workflows/wf_7a1c0cae-e8b/agent-a09c56bce6e245180.jsonl`, which is
**DERIVED, not the client's whole file** (D1278): the client's transcript was
scrubbed as above and then cut by `derive-remark-transcript.mjs`, which
TAKES LINES OUT and adds and changes nothing: it keeps, byte for byte and in
order, the rows of type `assistant` that hold a text block with some text or a
`tool_use` block (here two rows: the remark, and the call of `StructuredOutput`)
and leaves out every other row (the prompt, the attachments, the request shapes
and blobs, the thinking row, the tool's result): the whole file carries the
account's own instructions in its request rows. The control is
`tests/derive-remark-transcript.test.ts`: cut again the committed file is
itself, and among rows the rule must take out the script keeps those two lines
and nothing else. The one scenario that reads it is `a subagent whose last act
was a structured reply is never left without a summary row`.

`headless-two-replies.ndjson` (script `drive/scenarios/headless-two-replies.py`,
typed by a script as the others of this section are, D1223; headless,
`claude -p --model haiku --allowedTools=Workflow`, no permission bypass flag).
19 lines, 1 session (`14dd6fe0`). A workflow `wtwo` (run `wf_14b236a3-9c1`) of 2
`workflow-subagent`: `a1` (schema `{verdict}`) wrote the text "checking the
login form." and then, as its last act, called `StructuredOutput` with
`verdict` "CSRF token mismatch" (`PreToolUse` 11, `PostToolUse` 12); its
`SubagentStop` (14) carries no `last_assistant_message`; `a2` (no schema) called
no tool and ended with the plain final message "no issues found" (its
`SubagentStop` 10 carries it); the notification arrives (15) after both stops.
Scrubbed as above; the prompt, the closing messages and every tool payload were
read in full: the probe's own words only. Beside it,
`run-files/headless-two-replies/14dd6fe0-.../`: the run record
`workflows/wf_14b236a3-9c1.json`, `subagents/workflows/wf_14b236a3-9c1/journal.jsonl`,
and the two subagents' transcripts `agent-a2b1b3bbc45201d64.jsonl` (`a1`: two
rows, the remark and the call of `StructuredOutput`) and
`agent-ad0db45695b9302c2.jsonl` (`a2`: one row, its final message), both
**DERIVED, not the client's whole files** the same way as
`headless-remark-reply`'s (`derive-remark-transcript.mjs`, lines taken out and
nothing else; the whole transcripts carry the account's own instructions in
their request rows). The one scenario that reads them is `a structured reply or
a plain final message is the subagent's summary, found through the run`.

`run-files/r10-unstopped-plus-turn-limited/0b73c90b-.../subagents/workflows/<runId>/agent-<id>.jsonl`
(four files: the refused subagent `a2` and the turn-limited `a3` of each of the
two runs) are likewise **DERIVED, not the client's whole files** (D494): the
client's transcripts were scrubbed as above (substitutions 1 to 5) and then cut
by `derive-transcript-ends.mjs`, which TAKES LINES OUT and adds and changes
nothing: it keeps, byte for byte and in order, the rows of type `assistant`
that hold a text block with some text or a `tool_use` block, and the rows of
type `user` that hold a `tool_result` block, and leaves out every other row
(the prompt, the attachments, the request shapes and blobs, the thinking
rows). They show how each ended: `a2`'s one `Bash` call (`sleep 30`) answered
by the client's "Blocked: standalone sleep 30" error; `a3`'s calls (1, and 4)
each answered by its output, the last row being the result of the last call
and no assistant text after it. The control is
`tests/derive-transcript-ends.test.ts`. The scenario that reads them is the
D494 outline (`a turn-limited subagent of <calls> tool calls and one that ended
before any call are settled when the workflow finishes, none left running`).

`killed-reviewer-then-new-session.ndjson` (script
`drive/scenarios/killed-reviewer-then-new-session.py`, typed by a script as
the others of this section are, D1223). 48 lines, 2 sessions (the first
`ea80b69d`, lines 0 to 20; the second `5dab2c0a`, 21 to 47). Session 1: the
main agent inserts a brief (`metadata` `kind` `brief`, `run` `login-rework`,
`key` `login-form`, `brief_for` `reviewer`, `checkpointer` `reviewer`; 6, 7) and
starts a `reviewer` in the background (`SubagentStart` 14) that begins a `sh
pause.sh 120` call (`PreToolUse` 20); then the CLIENT PROCESS WAS KILLED with
SIGKILL (a subagent has no process of its own: the process tree under the pane
held the client, its MCP servers and the one Bash process, so no subagent can
be killed alone): the reviewer sends no stop and the session no end. Session 2,
started in the same folder by a new client: a `reviewer` (`a11ba3c6`) starts
(25), makes one Bash call, one checkpoint insert (`run` `login-rework`, `key`
`login-form`, 36, 37) and a hand-back, and stops (43); the session ends (47).
Scrubbed as above; the prompts, the insert and the closing messages were read
in full: the probe's own words only.

`kill-after-result-notified.ndjson` and `kill-after-result-unrecorded.ndjson`
(script `drive/scenarios/kill-after-result.py`, typed by a script as the
others of this section are, D1223; its first try, one subagent making 1 Bash
call and not 3, is not committed). One script in both: a workflow `wprompts` of
2 `workflow-subagent` whose prompts are computed from data (`items.map(x =>
agent('...' + x ...))`, labels `auth-reviewer` and `search-reviewer`), each
making 3 Bash calls (`echo auth-1` to `echo auth-3`, `echo search-1` to
`echo search-3`) and handing back `auth` and `search`. In `-notified` (38
lines, session `b9cbb3c8`) the client was killed with SIGKILL at the first
dump of the result's notification: the dump ends with that notification (line
37), after the two stops (33, 36), and the client's run record is complete
(`run-files/kill-after-result-notified/.../workflows/wf_62d27743-95d.json`,
each agent's `promptPreview`, its journal with a `result` line for each). In
`-unrecorded` (37 lines, session `8d8372d5`) it was killed at the last
subagent stop, before the notification: the dump holds no notification, and
the client left NO run record, only the run's `journal.jsonl` (one `launched`
and two `started` lines, no `result`), so the only place each subagent's prompt
is is that subagent's own transcript, which is not committed (it carries the
account's own instructions). Client fact: the run record is written before the
notification reaches the hooks, so no kill after the result leaves it absent;
the second recording is a kill one step earlier. Scrubbed as above; the prompts
and every payload were read in full: the probe's own words only.
`main-agent-closes-run-under-brief.ndjson` (script
`drive/scenarios/main-agent-closes-run-under-brief.py`, typed by a script as the
others of this section are, D1223). 54 lines, 1 session (`fc230f40`). The main
agent writes a brief through `treecontext_insert` (`PreToolUse` 6, echo 7: run
`login-rework`, key `login-form`, `brief_for` and `checkpointer` `reviewer`),
then launches a workflow of 2 `reviewer` subagents (`wbrief`, run
`wf_671a7ffe-8a5`; `SubagentStart` 15 and 17), each inside `sh pause.sh 40`
(`PreToolUse` 19, 20). While both are inside their pause the main agent calls
`treecontext_insert` with `{"kind":"run-close","run":"login-rework","reason":"closed
by the main agent"}` (`PreToolUse` 23, its `PostToolUse` echo 24, `PostToolBatch`
25): the reply it was given is the probe machine's server's (`writer` `main`,
`writer_src` `concurrent`, `_by_src` `pending`), which a test replaces with this
build's own through the insert bridge (D802). The two reviewers then write a
checkpoint each (`PreToolUse` 35 and 41), hand back (43, 48) and stop (46, 51);
the notification arrives at 52 and the session ends at 53. Scrubbed as above
(the account's configuration directory reads `/home/dev/.claude`, the probe
folder `/probe/work`); the three prompts, the helper's `SubagentStop` (message
`I can't tell what the user would type next here, so I'm suggesting nothing.`)
and every tool payload were read in full: the probe's own words only. No run
files are committed: no scenario bound to it reads the client's run files.

## 2.1.335 (recorded 2026-12-03, Linux)

Driven as for 2.1.332 (`drive/scenarios/r-sentback.py plain|clear`): the main
agent on Sonnet, the Agent-tool `reviewer` on haiku, permission mode auto. The
client's version, read from its own transcripts, is `2.1.335`. Each `.ndjson`
is the dump files in name order, one payload per line; scrubbed as for 2.1.332
(the probe folder `-probe-work` and `/probe/work`, the configuration directory
`/home/dev/.claude`, the home `/home/dev`, the user name `dev`). Read in full
before committing: every prompt, message, `tool_input` and `tool_response`;
the models' text is the probe's own words (`briefed`, `started`, `Review
finished, nothing to report.`, `REPORT-TEXT: login looks fine.`) and the main
agent's few sentences about that report. No run files.

Both sessions first write a brief for `reviewer` (run `login-rework`, key
`review`, checkpointer `reviewer`), then start a background `reviewer` told to
end with one plain sentence and call no tool (D1583's sent-back leg).

`sentback-leg-plain.ndjson`: the client still sends the briefed leg back.
In order: the reviewer's first `SubagentStop` (`stop_hook_active` false,
`last_assistant_message` its sentence); its PreToolUse and PostToolUse of
`SubagentHandback` (`tool_input.message` the report); the main agent's
`UserPromptSubmit` carrying the report as `<agent-message from="<agent id>">`
with the hand-back frame; its `PostToolBatch`; the second `SubagentStop`
(`stop_hook_active` true, no `last_assistant_message`). One session id and
one agent id throughout. The report reaches the main agent before the second
stop.

`sentback-leg-across-clear.ndjson`: as above, with the reviewer told to run
`sh pause.sh 25` before handing back, and `/clear` typed during that pause.
The first stop carries the old session id; then `SessionEnd` (reason `clear`)
and `SessionStart` (`source` clear) under a new id. The reviewer's pending
Bash PostToolUse, its `SubagentHandback`, the hand-back `UserPromptSubmit` and
the second stop all carry the NEW session id; the agent id is unchanged. No
registration of the leg exists under the new id.

`sentback-leg-with-checkpoint.ndjson` (`r-sentback.py checkpoint`, recorded
after the two above): as the plain one, but the reviewer first writes a
checkpoint under the brief's run and key (`kind` checkpoint, run
`login-rework`, key `review`; the store answered `writer` reviewer, checkpoint
number 1) and then stops with its closing sentence. The order after that is
the plain one's: first stop, `SubagentHandback`, the hand-back prompt, the
second stop with `stop_hook_active` true. It lets the key lookup's pointer to
the leg's return be read through a checkpoint the leg wrote itself.

`cross-session-message-receiver.ndjson` and `cross-session-message-receiver-2.ndjson`
(`drive/scenarios/xsession-message.py`, run twice): the receiving session of a
message another Claude Code session sent it with `SendMessage` (the sender's
own session is left out: its `ListAgents` reply lists the machine's other
sessions). The receiver was started with `--name recbee`, the sender with
`--name recay`. One message while the receiver was idle, then messages while
it was inside `sh pause.sh 40`. Read in full: the prompts are the probe's
words; the receiver's replies say the message held no request.

- The message reaches `UserPromptSubmit` as `prompt`, idle and busy. Head,
  exact: `<cross-session-message from="uds:/tmp/cc-socks/<pid>.sock"
  from-name="recay" from-mode="prompting">` then a newline; the body as sent,
  not indented; then `\n</cross-session-message>` at column zero, the last
  thing in the prompt. No frame sentence before or after.
- A closing tag quoted in the body arrives escaped: `<\/agent-message>` in the
  first recording, `<\/cross-session-message>` in the second.
- Idle: the message is its own prompt and starts its own turn. Busy: it is held
  until the running Bash call ends, then arrives as its own `UserPromptSubmit`
  inside that turn, before its `Stop`. Two messages sent while busy (second
  recording) arrive as two prompts, never joined.
- Not recorded: a message joined with a task notification or typed text, and
  `teammate-message`.

## 2.1.358 (recorded 2026-12-24, Linux)

One terminal session, typed by a script, on haiku, permission mode auto. The
client's version, read from its own transcript, is `2.1.358`. Scrubbed as for
2.1.335 (the probe folder `/probe/work` and `-probe-work`, the configuration
directory `/home/dev/.claude`). Read in full before committing: the prompts are
the probe's words, the one text the model wrote is part of a story about a
bridge, and no tool ran but `sleep 40`. A dump hook was registered on all 35
events the hooks reference names.

`esc-during-call-and-reply.ndjson`: 16 payloads, the dump files in name order,
CUT after the second `Interrupt` (what followed was a compaction).

| Lines | What | Events, in order |
| --- | --- | --- |
| 1, 2 | the start | `SessionStart`, `InstructionsLoaded` |
| 3 to 7 | a typed command that injects `echo lantern` | `UserPromptSubmit`, `UserPromptExpansion`, `PreSkillShellCommand`, `MessageDisplay`, `Stop` |
| 8 to 10 | Esc about 5 s into a foreground `sleep 40` (`toolu_01MrPD7yzxfmjqRHKqDYs27p`) | `UserPromptSubmit`, `PreToolUse`, `Interrupt`, and nothing else for the call: no `PostToolUse`, no `PostToolUseFailure`, no `PostToolBatch`, no `Stop` |
| 11 to 16 | Esc during a text reply | `UserPromptSubmit`, four `MessageDisplay`, `Interrupt`, no `Stop` |

`Interrupt` carries the common fields, `prompt_id`, `source` (`user`), `reason`
(`stop`) and `via` (`terminal`), and names no call. `PreSkillShellCommand`
(from 2.1.332) carries `tool_name`, `tool_input`, a `tool_use_id` that is not a
`toolu_` id, `command_name`, `command_source` and `invoked_by`; no event
follows it. `UserPromptSubmit` for the typed command holds the command as
typed; `UserPromptExpansion` names it.

`esc-during-call-and-reply.transcript.jsonl`: seven lines of the client's own
transcript of that session, taken by `derive-interrupt-transcript.mjs` (it
takes lines out and does nothing else), then scrubbed as the payloads are.
No hook was handed this file; it is where the events' `transcript_path`
points. In order: the first prompt; the assistant line with the call; the
call's result, which the client wrote itself (its words say the tool use "was
rejected", `toolDenialKind` `user-rejected`, `toolCallEnded`
`stopped_during_run`); the closing line (`interruptedMessageId`, the assistant
message's id); the second prompt; the partial reply (`isAbortedMidStream`);
its closing line. The result and closing lines are stamped some 20 to 30 ms
before the hook's start. WHEN they reached the file is not recorded, so a
binding that serves a prefix of the file is a test of a lag the reference
says may be, not of one that was seen.

Not recorded: a batch of parallel calls with an Esc (where a call that never
ran is marked `toolCallEnded` `stopped_before_run`); Esc at a permission
prompt, or a call declined there (the closing line that names no message is
taken for that one's); Esc while a subagent works; a client that exits while
the hook runs.

## 2.1.358 (recorded 2026-12-25, Linux)

Whose compaction a compaction is (D1881 to D1884). Headless (`claude -p`),
one session per file, in a throw-away home and a throw-away git repository.
The model was a small local server that answered from a script, so each file
is what the client itself does, the compaction (`trigger` auto) and its
events included, and every word of a model in it is the script's
(`SUBAGENT-REPORT finished.`, `MAIN-DONE.`, a two-line summary). The client's
version is read from the files it wrote. Each `.ndjson` is the dump files in
name order, one payload per line; scrubbed as for 2.1.332 (`/probe/work`, the
folder name `-probe-work`, the home `/home/dev`). Read in full before
committing: every prompt, message, `tool_input` and `tool_response`. No run
files.

`subagent-in-worktree-compacts.ndjson`: the main agent starts one
`general-purpose` subagent with `isolation: 'worktree'`, which runs two short
commands, is compacted, runs a third and reports. The three events of its
compaction (`PreCompact`, `SessionStart` with `source` compact, `PostCompact`,
lines 13, 15 and 16) carry the session's own `session_id` and
`transcript_path`, the subagent's `agent_id` and `agent_type`, and the
subagent's `cwd` (`.claude/worktrees/agent-<id>`). Between the first two, one
`SubagentStop` of the client's own summarizer, under an id of its own and an
empty `agent_type`. The main agent's directory never changes.

`subagent-in-main-compacts.ndjson`: the same with no isolation: the same
events, every `cwd` the main checkout's.

`workflow-subagent-in-worktree-compacts.ndjson`: a dynamic workflow of one
default subagent with `isolation: 'worktree'`: the same events, `agent_type`
`workflow-subagent`, `cwd` `.claude/worktrees/<run>-1`.

`enter-worktree-then-compact.ndjson`: no subagent. The main agent moves with
the client's own `EnterWorktree` tool and is compacted there. From that
call's PostToolUse on, `cwd` is the worktree and `transcript_path` lies in the
folder named for the worktree (`-probe-work--claude-worktrees-feat`). The
compaction's events carry no `agent_id`.

`cd-into-worktree-then-compact.ndjson`: no subagent. The main agent makes a
worktree and enters it with `cd` in a Bash call, and is compacted there: `cwd`
follows the `cd` (and `CwdChanged` fires), `transcript_path` stays in the
folder named for the main checkout.

`worktree-removed-then-compact.ndjson`: no subagent. The session is started
in a worktree (`.claude/worktrees/feat`, made by hand before the start); the
main agent's first command goes to the main checkout and removes that worktree.
From that call's PostToolUse on, `cwd` is the main checkout (and `CwdChanged`
fires), and the client tells the model that the primary working directory "is
no longer a git worktree" (in its request, not in an event). Every event's
`transcript_path`, the compaction's included, stays in the folder named for
the removed worktree. Recorded with `--dangerously-skip-permissions`
(`permission_mode` `bypassPermissions`) and a dump hook on eleven events (the
eight below, PostToolUseFailure, SubagentStart and SubagentStop).

The two before it were recorded with a dump hook on eight events only
(SessionStart, PreToolUse, PostToolUse, PreCompact, PostCompact, Stop,
SessionEnd, CwdChanged), so what they lack says nothing of the client.

A transcript's folder is the client's name for the directory it keeps the
session in: each character that is no ASCII letter or digit a dash. The client
below 2.1.323 sends the same three events for a subagent's compaction without
`agent_id` and `agent_type` (its changelog; 2.1.358 is the oldest version
these events were recorded on).

Seen on the same version by the unit's review, in recordings not kept here:
the folder also follows into a worktree made by hand and entered with
`EnterWorktree`, back with `ExitWorktree`, and with `/cd`. It does not follow
into a worktree a `WorktreeCreate` hook made (`EnterWorktree` with a `name`,
the hook running `git worktree add` outside the project): `cwd` is the
worktree from that call's PostToolUse on, whose `tool_response` names it
(`worktreePath`), and every event's `transcript_path` stays in the main
checkout's folder, after a resume from there too. The folder of a project
called `Früh_2.x é日本` ends in `-Fr-h-2-x----`; a path past 200 characters
is cut there and ends in a short code.

Three recordings of what the model is given of treecontext's answers (D1895,
D1896). All three are headless sessions of the real client in a throw-away
home, with treecontext installed by its own `install` and the model's API
stood in for by a small server that answers each request with the next call of
a fixed plan. So the calls were chosen by hand; every event is the client's.
Beside the substitutions above, `user@example.com` stands for the account and
host an export names, and the lines of the `treecontext_insert` calls that
filled the store first are left out of the first two (they carry nothing but
the notes' made-up text).

`other-hook-replaces-answers.ndjson` (2026-12-26): the public plugin
context-mode v2.2.25 beside treecontext, installed with `claude plugin
marketplace add` and `claude plugin install` from a clone of its repository.
Its PostToolUse hook matches `mcp__.*`.

| Call | PostToolUse holds | PostToolBatch holds |
| --- | --- | --- |
| status | the answer, 2,023 bytes | the same |
| query | the answer, 18,844 bytes | 333 bytes: the answer's last lines and `Cut, 18844 B. Call mcp__plugin_context-mode_context-mode__ctx_search(...)` |
| export of the whole journal, refused by treecontext for want of the acknowledgement | the answer, 449 bytes | the same |
| query | the answer, 18,830 bytes | 333 bytes, as above |

(336 in the file: the project's path in the pointer is three letters longer
after the substitution.) The plugin leaves an answer of up to 4,096 bytes
alone. A status answer over that size was not recorded.

`large-answers-set-aside.ndjson` (2026-12-25, treecontext 0.1.0-beta.5): no
other tool's hook. An export and a query answer 58,707 and 58,670 characters.
PostToolUse holds each whole; PostToolBatch holds the client's own
`<persisted-output>` text of 2,322 characters, which names the file it put the
answer in and opens with the answer's first 2 KB.

`other-hook-refuses-calls.ndjson` (2026-12-25, treecontext 0.1.0-beta.5): a
PreToolUse hook on `mcp__.*` that exits 2 with a reason on stderr. A dump hook
on PostToolBatch alone. Each call's account opens with
`PreToolUse:<tool> hook error: [<the hook's command>]:` and the reason; a
refused call has no event of its own.
