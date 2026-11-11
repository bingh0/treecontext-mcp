# Dynamic workflows and treecontext: what fits, what needs work

**Status: research for owner review, 2026-11-11. Nothing here is decided.**
It updates `docs/proposal-workflow-legs-2026-10-15.md`, which was written
before legs, runs and the ticket door existed (0.1.0-beta.3) and before
Codex CLI and Antigravity CLI were captured (0.1.0-beta.4). It is the
input to the 0.1.0-beta.5 charter, not the charter.

Verified on Claude Code 2.1.322 with treecontext 0.1.0-beta.4, Linux,
2026-11-11, by the probes listed in the appendix. Where a statement comes
from Claude Code's documentation and was not probed, it says "documented".

## 1. The recommendation in short

**Follow the workflow; never drive it.** A dynamic workflow is Claude
Code's own orchestration: Claude writes a script, a runtime runs many
subagents from it in the background, and only the final answer returns to
the conversation. treecontext should journal whatever workflow the
developer runs, started in any of the standard ways, and ask nothing of
the script. It should not ship a script, a skill or a grammar of its own.

Most of the journal already works inside a workflow. Beta.5 is then three
things, in this order:

1. **Fix what a workflow breaks today**: a `/clear` during a run, legs
   that end without a stop event, and the journal lagging a burst.
2. **Give a workflow run and its agents an identity in the journal**:
   which run, which agent, under which label, and tie the launch, the
   agents and the completion together.
3. **Say plainly how briefs and checkpoints are used from a workflow**:
   through named agent types, which already works end to end.

## 2. How a dynamic workflow works, in plain terms

- The developer asks for one ("use a workflow", the `ultracode` keyword,
  `/effort ultracode`, a saved `/command`, or the bundled
  `/deep-research`). Claude writes a JavaScript script and the runtime
  runs it in the background. (documented)
- The script calls `agent(prompt, options)` once per subagent. Options
  that matter here: `label` (a display name), `agentType` (a named custom
  subagent, as the Agent tool uses), `schema` (a structured reply),
  `isolation: 'worktree'` (its own git worktree), `model`.
- Intermediate results live in script variables, not in the
  conversation. What the agents did is otherwise kept only in Claude
  Code's own transcript files, which it deletes after 30 days and whose
  format it calls internal. The journal is the durable record.
- A run has a run id (`wf_…`) and each agent an agent id. The default is
  fewer than 10 agents per run (the "medium" size guideline); the hard
  limits are 16 at once by default (up to 256 by a setting) and 1,000 per
  run. (documented)
- A run can be paused, stopped and relaunched. A relaunch replays
  finished agents from saved results and runs the rest. An agent that
  stalls is restarted from its prompt with none of its earlier
  conversation, up to five times. (documented)
- There is no mid-run input. The documented advice for sign-off between
  stages is one workflow per stage. (documented)

## 3. What already fits (verified)

| Workflow feature | What treecontext does with it today |
| :-- | :-- |
| Every agent fires the subagent hooks and its tool calls carry its agent id | Captured as that agent's rows, registered at start, retired at stop. Nothing new needed. |
| A named agent type (`agentType`) | The whole leg contract of beta.3 works: the brief is found by role, the leg starts with the brief and the checkpoint in effect, checkpoints are numbered, a checkpointer that stops without one is sent back once, the key lookup and the summary row are right. |
| One workflow per stage; a stalled agent restarted with no memory | This is what checkpoints are for: the next stage or the restarted agent starts from the checkpoint in effect. The two designs agree. |
| Relaunch from saved results | Replayed agents fire no events at all, so nothing is registered or captured twice. |
| An agent that starts a headless worker (`treecontext run -- claude -p`, `codex exec`, `agy -p`; all three run live) | Works: the worker gets its lane, first moment, capture through its own client's hooks, summary and retirement. The agent's shell has the parent session's id to pass as `--parent`. A worker already running when `/clear` is typed runs on to its end. |
| Many agents at once | At 16, 32 and 64 agents: every agent registered once, every write landed, no capture gap, hooks stayed fast (at 64: start hook median 236 ms, worst 724 ms). |
| A reply through the hand-back tool (auto mode) | The summary row is still written, from the agent's transcript. |
| The run's completion | Arrives as an ordinary prompt (a task notification) and is captured as a user turn. |

## 4. What needs work

Each item says what happens today, and what this research recommends.
"Workaround" means a way to live with it now; "change" means work in
treecontext.

### 4.1 A `/clear` while a run is going (the owner's first ask)

**Today.** Claude Code ends the old session and starts a new one. The
workflow's agents keep running, and from that moment their events carry
the *new* session's id. treecontext, at the clear, marks those agents as
stopped; they are not registered in the new session. Nothing is lost
(their rows land in the new session), but one agent's rows are split over
two sessions and the registry says it ended when it had not.

**Recommend (change).** An agent's identity is its run id and agent id,
never the session. At a clear, a running workflow's agents move with the
session chain instead of being stopped. The old session's last stop event
already names the running workflow, and the agents' next events arrive
under the new session, so there is evidence on both sides.

### 4.2 Which run, which agent, which label

**Today.** A default agent (no `agentType`) has the type
`workflow-subagent`, the same for every agent of every workflow. The
journal shows them all as one writer. The run id and the script's label
are stored nowhere. The launch, the agents and the completion are three
unrelated things in the journal.

**What Claude Code offers.** The run id is in the launch's result and in
every agent's transcript path. The label is not in any hook payload, but
Claude Code writes it to the run's own files (`journal.jsonl`, and
`agent-<id>.meta.json`). It is rarely there when the agent starts (3 of
64) and is there by the agent's first tool call and at its stop.

**Recommend (change).** Record the run id and, when readable, the label
on an agent's registration and show both wherever a writer is shown
("sweep-3 of audit-routes"). Journal a workflow run as a unit: opened at
the launch, each agent a member, closed at the completion, exportable as
one. Reading the label from Claude Code's files is best effort: identity
never depends on it, and a missing label is said, not guessed.

**Open question for the owner.** Whether a workflow run should *be* a
treecontext run (same word, same export, same lookup), opened without a
brief, or a separate notion beside it. This research leans to "the same":
one idea of a run, whoever started it.

### 4.3 Briefs and checkpoints for workflow agents

**Today.** A brief is addressed to a role, and a role is an agent type.
With `agentType` it works (§3). For default agents the only address is
`workflow-subagent`, and a brief for that role catches *every* default
agent of *every* workflow in the store until its run closes; in the probe
it made two unrelated agents of a later workflow legs of the earlier run.
Agents running side by side under one key also leave two checkpoints in
effect.

**Recommend (workaround, documented; one small change).** Named agent
types are the supported way to give a workflow's agents briefs and
checkpoints. That is Claude Code's own primitive ("custom subagents: the
worker primitive workflows orchestrate"), not a treecontext invention.
Default agents are journaled, identified and summarised, and get no
brief. The change: refuse or scope a brief for `workflow-subagent`, since
it cannot mean what its writer intends. Addressing a brief by label is
not recommended: the label is not known when the agent starts, which is
the only moment a brief can be handed over.

### 4.4 Agents that end without a stop event

**Today.** An agent cut by a turn limit, a stalled agent, and (documented)
one the developer stops, fire no stop event. Their registration stays
live. An agent with a structured reply (`schema`) does fire a stop, but
with no final message, and gets no summary row; its reply exists only as
a captured tool call.

**Recommend (change).** Settle a run's agents at its completion: the
completion notification and the run's result file say which agents
returned and which did not, so an agent with no stop is retired as cut,
with that reason. A structured reply becomes the agent's summary row
(the 2026-10-15 proposal's "change B", never built).

### 4.5 The journal lags a burst

**Today.** The server moves captured events into the journal 20 at a
time, every 5 seconds, and not at all when it shuts down. A 64-agent
burst took up to 85 seconds to appear (32 agents: about 50). Two things
follow. A short headless run exits with its rows still waiting (a later
session picks them up). And a note written by an agent is shown as the
main session's until its own captured call is processed, which is that
same wait.

**Recommend (change).** Drain again at once while a batch comes back
full, and drain on shutdown. This is ordinary engineering, not a ruling,
and it shortens the wrong-writer window with it. Identical tool calls by
different agents are also folded into one row today (62 of 63 identical
calls at 64 agents kept no row of their own); the fold should not cross
agents.

### 4.6 The pointer at the completion

**Today.** A background launch gets no pointer to its legs' results; the
fence (D369) says this reopens if the client lets a hook see the
completion. It does: the completion is a prompt a hook sees, carrying the
launch's call id.

**Recommend (change).** At the completion, add one line of context
naming the run in the journal and how to read its agents' summaries.
After a `/clear` this line is the new session's only link to work it
never saw start.

### 4.7 Smaller items

- **Worktree-isolated agents.** The agent runs in a temporary worktree
  named after the run, removed afterwards if unchanged. Its rows stay in
  the parent session's lane and record no worktree. *Recommend: leave as
  is and say so.* A lane per temporary worktree would be noise.
- **A worker started by an agent** records the session as its parent,
  not the agent, because the agent's shell has no agent id. The session
  id in that shell follows a `/clear`, so two workers of one workflow run
  can name two different parent sessions, one from before the clear and
  one from after. *Recommend (change, small):* join the worker to its
  agent through the agent's own captured shell call, whose output holds
  the door's line naming the worker; the workflow run then holds its
  workers whichever session they named.
- **Orientation cost.** In these probes no agent ran the session-start
  routine, but they were small models with one-line tasks. *Recommend:
  measure in dogfood before changing the worker card.*
- **Exit and background.** A run does not continue on its own after the
  session is backgrounded or exited; it continues when relaunched,
  possibly from another session (documented, not probed). Identity by run
  id (§4.2) covers it; a probe should confirm.
- **Retention.** A whole run is one session to the retention valve, and a
  session that lives through several clears is long. No change proposed;
  the limits are per project in `treecontext.toml`.

## 5. Should treecontext ship a dispatch skill?

**Recommend: no, and say so on the fence.** The 2026-10-15 proposal had
`treecontext install` write a dispatch skill, a generic workflow script
and an agent definition. Reasons against, now:

- The standard ways to start a workflow are good and are what the
  documentation teaches. A shipped script is a second way to orchestrate,
  which is the opposite of following best practice.
- The script interface is young and moving (resume rules changed in three
  releases this autumn). A shipped script would have to track it.
- Everything the skill was for is reachable without it: bounded legs are
  a named agent type plus a brief (§4.3), and one workflow per stage is
  Claude Code's own advice.

What treecontext should ship instead is a page: a short "workflows"
section in the README and the reference skill saying how a workflow
that wants briefs and checkpoints is written (name an agent type per
role, write the brief before the launch, one key per strand of work).
If a ready-made workflow is ever wanted, Claude Code's own channel for
that is a plugin's `workflows/` directory, not the installer.

## 6. A proposed shape for beta.5

In order, each a unit the charter would rule on:

1. The `/clear` chain for running agents (§4.1).
2. Run and agent identity; a workflow run as a unit (§4.2); agents
   settled at completion, structured replies as summaries (§4.4).
3. The completion pointer (§4.6).
4. The drain under load and at shutdown; no fold across agents (§4.5).
5. Briefs through named agent types, documented; the generic-role brief
   refused or scoped (§4.3); the README and reference-skill page (§5).

Left out on purpose: a dispatch skill; briefs by label; lanes for
temporary worktrees; a context watchdog for long agents (deferred in the
earlier proposal, still deferred); legs on Codex CLI and Antigravity CLI
(a workflow reaches them as headless workers already).

## 7. Questions for the owner

1. Is a workflow run a treecontext run, opened without a brief (§4.2)?
2. Is "named agent types for briefed legs, nothing for default agents"
   acceptable, or should default agents get some lighter hand-over?
3. Should the dispatch skill be declined on the fence now (§5)?
4. How much should the journal rely on Claude Code's run files for the
   label, given they are called internal (§4.2)?

## Appendix: the probes

All headless (`claude -p`) in an isolated home directory with
treecontext installed into it and logging hooks beside its own, except
P1, which the owner ran at the terminal.

| Probe | What ran | Result |
| :-- | :-- | :-- |
| Pilot | 2 default agents, one writing a note | Events and payload keys as on 2.1.319: agent type `workflow-subagent`, parent's session id, run id in the launch result and transcript path, completion as a task notification. |
| P1 | 3 agents waiting 150 s, `/clear` right after launch, auto mode | Agents' events switch to the new session id; completion lands in the new session; treecontext stopped the agents' registrations at the clear; replies came through the hand-back tool with no final message on the stop event. |
| P2 | 16, 32, 64 agents at once, one write each | All registered once, all writes landed, no gap; drain lag up to 85 s at 64; notes stamped as the main session's until their echo; identical calls folded. |
| P3 | A finished 3-agent run relaunched by its run id | No subagent events on replay; same run id, new task id. |
| P4 | An agent starting `treecontext run -- claude -p` | Worker registered, journaled and retired; parent recorded as the session. |
| P5 | Where the label is | In the run's `journal.jsonl` and `agent-<id>.meta.json`; at the agent's start in 3 of 64 and 4 of 32 cases. |
| A | Two agents of one named type, one key, in sequence | Brief and checkpoint handed over at start; checkpoints 1 and 2; second agent sent back once to write its checkpoint; key lookup correct. |
| B | Two default agents under a brief for `workflow-subagent` | Both became legs; two checkpoints in effect; the brief later caught unrelated agents of another workflow. |
| C | A schema agent, a worktree agent, a turn-limited agent, a stalled agent | Schema: stop with no final message, no summary row. Worktree: temporary worktree named after the run, rows in the parent's lane. Turn limit: no stop event, registration left live. Stalled (1 ms window): one start, no stop, result null. |

| N1 | Two agents starting a `codex exec` and an `agy -p` worker (Codex CLI 0.167.0, Antigravity CLI 1.5.5), `/clear` right after launch | Both workers registered, captured in their own lanes, summarised and retired; no gap. The clear landed before either worker began, and both named the new session as parent: the session id in an agent's shell follows the clear. |
| N2 | The same, `/clear` 33 s after launch, with the Codex worker mid-task | The Codex worker and two shell commands in flight ran on through the clear and returned under the new session. The Codex worker's parent is the old session, the agy worker's (started after) the new one. The agents' registrations were again stopped at the clear. |

A beta tester's field report (issue #14 on the public repository, about
850 role-named workflow agents over 18 days) independently shows the
structured-reply gap of §4.4 and the role-keyed brief lifetime of §4.3.

Not probed: a relaunch after a failed agent; a run continued from a
background or resumed session; `/compact` during a run; a real stall
restart (the probe's window was too short for an attempt to begin).
