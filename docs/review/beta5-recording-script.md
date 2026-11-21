# beta.5: a script for four recordings

You will make four recordings of what Claude Code sends to its hooks. The beta.5
tests replay them. Each recording unblocks scenarios that cannot be tested
without it. Do them in this order: 1, 2, 3, 4.

A recording here is one file with one line per hook event, exactly as Claude
Code sent it. You do not write any of it. You run a short session in a scratch
directory, collect the events, scrub your name and paths out, read the result,
scan it, and commit it.

Places marked **FIRST TRY IS A PROBE** are things nobody has seen yet (what
Claude Code asks, which variable holds a value). Do the step as written, look
at what happens, and write it down for the main session.

## Before you begin

### What to check

1. Claude Code version. Run `claude --version` and write it down. The
   recordings so far are 2.1.319 to 2.1.328. Any version works. The version is
   the name of the folder the files go in.
2. Which treecontext build is installed. Run both:

   ```bash
   treecontext --version     # prints "treecontext 0.1.0-beta.N" (on stderr)
   treecontext doctor
   ```

   - Recordings 3 and 4 do not depend on the build. They record what the client
     sends, and nothing treecontext does changes that.
   - Recordings 1 and 2 call treecontext tools. The tool replies are written
     into the recording, so they carry the build's own words. All the earlier
     recordings (2.1.327 and 2.1.328) were made with the installed
     `0.1.0-beta.4`; the fixtures README says so, as the recorder's knowledge,
     because no payload names a version. Use the same build here unless you were
     told to use beta.5. Either is accepted. Write down which one you used.
   - Look for: `--version` printing `0.1.0-beta.4` or `0.1.0-beta.5`. The source
     tree still says beta.4 at this point of the build, so a build made from it
     prints beta.4 even if it holds beta.5 changes; if you installed a build
     from the beta.5 branch, treat it as beta.5 and say so. Read `treecontext
     doctor`'s output for the build and the store's schema (45 means beta.5 has
     opened the store, 37 is beta.4's). What `doctor` prints for these is not
     documented in the repo: **FIRST TRY IS A PROBE**; paste its first lines into
     your notes.
3. Node and treecontext must be on your `PATH` in the shell where you start
   Claude Code. Recording 1 needs it, because the subagents run
   `treecontext run`.

### A scratch directory

Make one directory per recording, outside any real project. Nothing private is
then in it. Use these names:

```bash
cd ~/scratch/tc-recordings 2>/dev/null || mkdir -p ~/scratch/tc-recordings
for d in rec1a rec1b rec1c rec1d rec1e rec2 rec3 rec4a rec4b; do
  mkdir -p ~/scratch/tc-recordings/$d && git -C ~/scratch/tc-recordings/$d init -q
done
```

The loop also runs `git init` in each one. Each new directory gets its own
treecontext store, so nothing from your real projects mixes in (this is how the
earlier probes were run; the repo does not state the rule for the store, so
check `treecontext status` in the new directory shows an empty store).

Start Claude Code from inside the scratch directory, with a cheap model and no
permission prompts, as the earlier recordings did:

```bash
claude --model haiku --permission-mode bypassPermissions
```

Your own Claude Code settings, instructions and MCP servers load as usual.
That is what the earlier recordings did too. It means some of your own text can
land in a recording (for example, the name of your instructions file). The
reading step at the end exists for that.

### Switching recording on

Every recording needs the "dump hook": a tiny script that Claude Code runs for
each hook event. It receives the event on its standard input and saves it in a
file of its own, named for the moment it ran. A settings file registers it on
all 33 event names. This is the kit the earlier probes used, written out here so
this page stands alone.

Make the file `~/scratch/tc-recordings/setup-recording.sh` once:

```bash
mkdir -p ~/scratch/tc-recordings
cat > ~/scratch/tc-recordings/setup-recording.sh <<'EOF'
#!/bin/sh
# usage: setup-recording.sh <scratch directory>
# Writes the dump hook and the settings that register it on all 33 events.
set -e
D=$(cd "$1" && pwd)
mkdir -p "$D/.claude" "$D/dump"
cat > "$D/log-hook.sh" <<'HOOK'
#!/bin/sh
# Logs one hook payload per file, into the dump folder beside this script.
d="$(dirname "$0")/dump"
mkdir -p "$d"
f="$d/$(date +%s.%N)-$$.json"
cat > "$f"
exit 0
HOOK
chmod +x "$D/log-hook.sh"
# A wait the subagents can run. Claude Code's Bash tool refuses a bare
# "sleep N" command, so the scripts below call this file instead.
printf '#!/bin/sh\nsleep "$1"\n' > "$D/pause.sh"
chmod +x "$D/pause.sh"
node -e '
const events = "SessionStart Setup UserPromptSubmit UserPromptExpansion PreToolUse PermissionRequest PermissionDenied PostToolUse PostToolUseFailure PostToolBatch Notification MessageDisplay SubagentStart SubagentStop TaskCreated TaskCompleted Stop StopFailure TeammateIdle InstructionsLoaded ConfigChange CwdChanged DirectoryAdded FileChanged WorktreeCreate WorktreeRemove PreCompact PostCompact PreModelSwitch PostModelSwitch Elicitation ElicitationResult SessionEnd".split(" ")
const cmd = process.argv[1]
const hooks = {}
for (const e of events) hooks[e] = [{ hooks: [{ type: "command", command: cmd }] }]
console.log(JSON.stringify({ hooks }, null, 1))
' "$D/log-hook.sh" > "$D/.claude/settings.json"
echo "recording switched on in $D (payloads go to $D/dump)"
EOF
chmod +x ~/scratch/tc-recordings/setup-recording.sh
```

(The 33 event names are the ones in `tests/fixtures/claude-code-hooks/events.json`.
The settings give no `matcher`, so the hook runs on every event, as the kit
did.)

Switch it on in a scratch directory before you start Claude Code in it:

```bash
~/scratch/tc-recordings/setup-recording.sh ~/scratch/tc-recordings/rec3
```

Check once that it works, before the real run: start `claude` in that
directory, type `hi`, then `/exit`. `ls dump | head` must list files, and
`grep -l SessionEnd dump/*` must name one. Then empty the folder (`rm dump/*`) so
the real run starts clean. Claude Code may ask you to trust the new hooks the
first time; say yes.

Each payload file is one line of JSON. The recording is those files joined in
name order. The names are the time to the nanosecond, so name order is time
order; two payloads from the same instant keep the order their hooks started.
The join command, which you run in the scratch directory when the session is
over:

```bash
LC_ALL=C awk 1 dump/*.json > raw.ndjson   # awk 1 adds a missing line end
wc -l < raw.ndjson ; ls dump | wc -l      # the two numbers must be equal
```

### The watcher

Recordings 3 and 4 need you to act at one moment: one subagent finished, two
still in their pause. This small script watches the dump folder and tells you.
Make the file `~/scratch/tc-recordings/ready.sh` once:

````bash
cat > ~/scratch/tc-recordings/ready.sh <<'EOF'
#!/bin/sh
# usage: run in a scratch directory (rec3, rec4a, rec4b) from a second terminal,
# after pasting the workflow prompt. It watches the dump folder and says when to act:
# one workflow subagent has stopped and two have started their pause.
cd "${1:-.}" || exit 1
while :; do
  python3 - <<'PY'
import json,glob,sys
stop=0; calls=0; ev=[]
for f in sorted(glob.glob('dump/*.json')):
    try: ev.append(json.load(open(f)))
    except Exception: continue
# only what came after the newest workflow launch, so an older try left in dump is not counted
last=max([i for i,e in enumerate(ev) if e.get('hook_event_name')=='PreToolUse' and e.get('tool_name')=='Workflow'], default=-1)
if last<0: print('no workflow launched yet -> wait'); sys.exit(0)
for e in ev[last:]:
    n=e.get('hook_event_name'); t=e.get('agent_type')
    if n=='SubagentStop' and t=='workflow-subagent': stop+=1
    if n=='PreToolUse' and t=='workflow-subagent' and 'pause.sh' in str((e.get('tool_input') or {}).get('command','')) and 'cat ' not in str((e.get('tool_input') or {}).get('command','')): calls+=1
state='ACT NOW' if (stop==1 and calls==2) else ('TOO LATE, start again' if stop>1 else 'wait')
print(f'workflow subagents stopped: {stop} (want 1)   pauses started: {calls} (want 2)   -> {state}')
sys.exit(0 if state=='wait' else 1)
PY
  [ $? -ne 0 ] && { printf '\a'; break; }
  sleep 1
done
EOF
chmod +x ~/scratch/tc-recordings/ready.sh
````

Before each real run the `dump` folder must be empty (`rm dump/*` after the
`hi` check), or the check session ends up in the recording.

### Time and cost

These are estimates. The repo records no token counts for the earlier probes.
Every agent is on haiku and every task is one harmless command.

| Recording | Sessions | Time | Tokens (haiku, estimate) |
| --- | --- | --- | --- |
| 1, five variants | 5 | 5 to 10 minutes each | 100,000 to 300,000 each |
| 2 | 1 | 10 minutes | 200,000 to 400,000 |
| 3 | 1 (and a retry or two) | 5 minutes | 100,000 to 200,000 |
| 4, two variants | 2 | 5 to 8 minutes each | 100,000 to 200,000 each |

Most of the tokens are each subagent loading your configuration, not the task.
Make sure no other heavy test runs are going on the machine at the same time.
The waits below are generous on purpose.

### Waiting inside a subagent

Claude Code's Bash tool refuses a command that is only `sleep N` (found on the
first try of recording 1e, 2026-11-21: the subagent and the worker were both
told to use a monitor or a background run instead, and did not wait). So the
scripts here never say `sleep`. They run `sh pause.sh N`, a two-line file that
`setup-recording.sh` writes into the scratch directory. No wait is longer than
110 seconds, because a Bash call is cut off at two minutes.

Check it once before recordings 1e, 3 and 4: in a Claude Code session in that
directory, ask "Run the Bash command `sh pause.sh 5` and reply done". It must
take about five seconds and not be refused. If it is refused, stop and tell the
main session what the refusal said.

### How to run a workflow script

A workflow is a short JavaScript script Claude runs with its `Workflow` tool.
In every recording you paste a prompt that gives Claude the whole script and
tells it to run the script unchanged. Look at the `Workflow` tool call Claude
makes: if it rewrote the script, stop that session and start again (a
rewritten script records the wrong thing).

The first line of a script is always `export const meta = {...}`. It names the
workflow. `agent(prompt, options)` starts one subagent. `parallel([...])` runs
the list at once.

### Reading a result

When the workflow finishes, Claude Code puts a message in the conversation
that starts with a task notification and says the workflow finished. A
"completed" notification is what you want in recordings 1 and 2. In 3 and 4 the
point is what happens before it.

---

## Recording 1: a subagent that starts `treecontext run` workers

**Purpose.** Records a workflow subagent starting headless workers (a worker is
a separate `claude -p` process that `treecontext run` starts and tracks). It
unblocks all of unit 18, nine scenarios; no recording holds a worker inside a
workflow today.

There are five small variants. Each is its own session in its own directory and
makes its own file. Every worker is `claude -p --model haiku` told to reply with
one word.

**First try is a probe: the real parent id.** The research note says an agent's
shell has the parent session's id, to pass as `--parent`. Which variable holds
it is not written down anywhere (the kit does not say either). These scripts pass the made-up name `probe-parent`
instead. A made-up parent is recorded as declared and is not linked to the
session. If the scenarios need the real id, ask the main session which variable
to use and change `--parent probe-parent` in the scripts.

**Variant 1a: one worker.**

1. Directory and hook kit:

   ```bash
   cd ~/scratch/tc-recordings/rec1a
   ```

   Run `~/scratch/tc-recordings/setup-recording.sh .` here. Start Claude Code: `claude --model haiku --permission-mode bypassPermissions`

2. Paste this prompt:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wworker1', description: 'one subagent starts one worker', phases: [{ title: 'Run' }] }
   const CMD = 'treecontext run --run wfw1a --role probe-worker --no-key --parent probe-parent --prompt "Reply with only the word ok." -- claude -p --model haiku'
   const r = await parallel([() => agent('Run this one Bash command exactly as written, then reply with only the word done: ' + CMD, { label: 'w1', phase: 'Run', model: 'haiku' })])
   return r
   ```
   ````

3. Wait for the workflow's result message (about a minute).
4. Type `/exit`.

**Variant 1b: two workers.** Same as 1a, in `~/scratch/tc-recordings/rec1b`,
with this script (two subagents, one worker each):

````text
Call the Workflow tool with exactly this script, unchanged. Do not change
anything in it. Do nothing else.

```js
export const meta = { name: 'wworker2', description: 'two subagents start one worker each', phases: [{ title: 'Run' }] }
const CMD = (i) => 'treecontext run --run wfw1b --role probe-worker --no-key --parent probe-parent --prompt "Reply with only the word ok' + i + '." -- claude -p --model haiku'
const r = await parallel([1, 2].map(i => () => agent('Run this one Bash command exactly as written, then reply with only the word done: ' + CMD(i), { label: 'w' + i, phase: 'Run', model: 'haiku' })))
return r
```
````

**Variant 1c: a chain of 2, then a chain of 3.** In `rec1c`. One subagent runs
two workers one after the other. A second subagent runs three, one after the
other. (The node says "a chain of 2 then 3"; this is the reading used here. If
you meant something else, say so before you record.)

````text
Call the Workflow tool with exactly this script, unchanged. Do not change
anything in it. Do nothing else.

```js
export const meta = { name: 'wworkerchain', description: 'chains of two and three workers', phases: [{ title: 'Run' }] }
const CMD = (c, i) => 'treecontext run --run wfw1c --role probe-worker --no-key --parent probe-parent --prompt "Reply with only the word ' + c + i + '." -- claude -p --model haiku'
const chain = (c, n) => 'Run these Bash commands one after the other, each as its own call, and start each one only after the one before it has finished. Then reply with only the word done. ' + [...Array(n).keys()].map(k => (k + 1) + ') ' + CMD(c, k + 1)).join(' ')
const r = await parallel([
  () => agent(chain('a', 2), { label: 'chain2', phase: 'Run', model: 'haiku' }),
  () => agent(chain('b', 3), { label: 'chain3', phase: 'Run', model: 'haiku' }),
])
return r
```
````

**Variant 1d: a worker still running after the result.** In `rec1d`. The
subagent starts a detached worker that runs for about a minute and answers at
once. The workflow's result arrives while the worker is still going.

1. Paste:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wworkerdetached', description: 'a worker left running past the result', phases: [{ title: 'Run' }] }
   const CMD = "nohup treecontext run --run wfw1d --role probe-worker --no-key --parent probe-parent --prompt 'Run the Bash command sh pause.sh 60 and then reply with only the word late.' -- claude -p --model haiku --permission-mode bypassPermissions > /dev/null 2>&1 &"
   const r = await parallel([() => agent('Run this one Bash command exactly as written. It starts in the background and returns at once. Do not wait for it. Then reply with only the word started: ' + CMD, { label: 'w1', phase: 'Run', model: 'haiku' })])
   return r
   ```
   ````

2. When the result message arrives, do NOT exit. Wait about 90 seconds more for
   the worker to finish on its own. The recording should hold the worker's
   events after the result.
3. Type `/exit`.

**Variant 1e: one worker before a `/clear`, one after.** In `rec1e`. Two
subagents. The first starts a worker that runs about 40 seconds. The second
waits 25 seconds and then starts its worker. You type `/clear` about 10 seconds
after the workflow starts, so the second worker starts after the clear. (Per the
research note, the session id in an agent's shell follows a clear.)

1. Paste:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wworkerclear', description: 'one worker before a clear and one after', phases: [{ title: 'Run' }] }
   const CMD = (i, p) => 'treecontext run --run wfw1e --role probe-worker --no-key --parent probe-parent --prompt "' + p + '" -- claude -p --model haiku --permission-mode bypassPermissions'
   const r = await parallel([
     () => agent('Run this one Bash command exactly as written, then reply with only the word done: ' + CMD(1, 'Run the Bash command sh pause.sh 40 and then reply with only the word one.'), { label: 'before', phase: 'Run', model: 'haiku' }),
     () => agent('First run the Bash command `sh pause.sh 25`. Then run this one Bash command exactly as written, then reply with only the word done: ' + CMD(2, 'Reply with only the word two.'), { label: 'after', phase: 'Run', model: 'haiku' }),
   ])
   return r
   ```
   ````

2. Watch the clock. About 10 seconds after Claude starts the workflow, type
   `/clear` and press Enter.
3. Wait for the workflow's result message to appear in the cleared session (up
   to about 90 seconds).
4. Type `/exit`.

**What a good result looks like (all five).** The recording holds, for each
worker, a `Bash` `PreToolUse` and `PostToolUse` of the subagent whose command
is the `treecontext run ...` line, and the worker's own session (its own
`SessionStart`, prompt, `Stop`). The subagent's Bash result holds a line
starting `treecontext:`. Check:

```bash
grep -c 'treecontext run' dump/*   # files naming the command; expect at least 1 per worker
grep -l 'probe-worker' dump/* | wc -l
```

**A failed attempt.** The `Workflow` call has a different script than you
pasted. The Bash result says `command not found` (treecontext is not on the
PATH). The worker's output holds an error instead of `ok`. In 1d the worker
ended before the result arrived (then you did not start it detached). In 1e
both workers started on the same side of the `/clear`. Delete `dump` and
run the variant again.

**Where the files land.** After the scan steps below, one file per variant in
`tests/fixtures/claude-code-hooks/<claude version>/`. Suggested names:
`workflow-worker-1.ndjson`, `workflow-worker-2.ndjson`,
`workflow-worker-chains-2-and-3.ndjson`, `workflow-worker-left-running.ndjson`,
`workflow-worker-before-and-after-clear.ndjson`. Also the run files (see
"Collect and scrub").

---

## Recording 2: a `reviewer` next to two default subagents, under a brief, then a second launch

**Purpose.** Records a workflow whose subagents include the custom type
`reviewer` under a brief, each reviewer writing a checkpoint before it ends,
followed by a second launch that starts a reviewer again. It unblocks six
scenarios (D499, D500, D549).

A brief is a note the main agent writes with `treecontext_insert`, addressed
to a subagent type. A checkpoint is the note that a subagent of that type
writes at the end.

1. Directory and a `reviewer` agent type:

   ```bash
   cd ~/scratch/tc-recordings/rec2
   mkdir -p .claude/agents
   cat > .claude/agents/reviewer.md <<'EOF'
   ---
   name: reviewer
   description: Reviews one small thing and writes a checkpoint
   model: haiku
   ---
   You are a reviewer. Do exactly what the task says, nothing more.
   EOF
   ```

   (The earlier recording `workflow-named-agent-type` used a `reviewer` type
   too. How it was defined is not recorded, so **first try is a probe**: this is
   Claude Code's normal custom-agent file, and the check below tells you if it
   was picked up.) Run `~/scratch/tc-recordings/setup-recording.sh .` here. Start Claude Code
   with `claude --model haiku --permission-mode bypassPermissions`. If the new agent type is not picked up, quit and
   start again once.

2. Paste this prompt to write the brief:

   ```text
   First load the treecontext_insert tool with ToolSearch. Then call
   treecontext_insert once with this content and this metadata, and nothing else.
   content: "Review the one small item you are given and checkpoint what you found."
   metadata: {"kind": "brief", "run": "wrev", "key": "review", "brief_for": "reviewer", "checkpointer": "reviewer"}
   Reply with only the word briefed.
   ```

3. Paste this prompt to launch the first workflow (two reviewers, two default
   subagents):

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreview', description: 'two reviewers and two default subagents', phases: [{ title: 'Run' }] }
   const rev = (i) => () => agent('Load the treecontext_insert tool with ToolSearch. Call treecontext_insert once with the content "reviewer ' + i + ' checked: ok" and the metadata {"kind": "checkpoint", "run": "wrev", "key": "review"}. Then run the Bash command `echo r' + i + '` and reply with only the word r' + i + '.', { label: 'r' + i, phase: 'Run', agentType: 'reviewer' })
   const def = (i) => () => agent('Run the Bash command `echo d' + i + '`, then reply with only the word d' + i + '.', { label: 'd' + i, phase: 'Run', model: 'haiku' })
   const r = await parallel([rev(1), rev(2), def(1), def(2)])
   return r
   ```
   ````

4. Wait for the result message. Then paste this prompt to launch the second
   workflow (one reviewer, started after the first has finished):

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreview2', description: 'a second launch with one reviewer', phases: [{ title: 'Run' }] }
   const r = await parallel([() => agent('Load the treecontext_insert tool with ToolSearch. Call treecontext_insert once with the content "reviewer 3 checked: ok" and the metadata {"kind": "checkpoint", "run": "wrev", "key": "review"}. Then run the Bash command `echo r3` and reply with only the word r3.', { label: 'r3', phase: 'Run', agentType: 'reviewer' })])
   return r
   ```
   ````

5. Wait for the second result message. Type `/exit`.

**What a good result looks like.** Two workflow launches in one session. In
the first, `SubagentStart` with `agent_type` `reviewer` twice and
`workflow-subagent` twice. Each reviewer has a `PostToolUse` of
`mcp__treecontext__treecontext_insert` (its checkpoint) before its `SubagentStop`.
The second launch has one `reviewer`. Check:

```bash
grep -l '"reviewer"' dump/* | wc -l        # files naming the reviewer type
grep -l 'treecontext_insert' dump/* | wc -l   # the brief, then one checkpoint per reviewer (3 in all)
```

To see what treecontext thinks happened, run `treecontext_status` in the same
session (or `treecontext export --run wrev` after exit) and keep it for the
report if something looks wrong. Do not commit it.

**A failed attempt.** A reviewer ended with no `treecontext_insert` of its own:
the small model skipped the tool. (A reviewer that stops with no checkpoint is
sent back once by treecontext, so you may see a second turn for it. That is a
useful recording too, but the plan wants each reviewer to write one before it
ends; run again if neither did.) A subagent's `agent_type` reads
`workflow-subagent` where you expected `reviewer`: the agent file was not
loaded. The brief insert was refused. Delete `dump` and start again (use
a new directory, or a new run name, because the store keeps the first try).

**Where the file lands.** `tests/fixtures/claude-code-hooks/<claude version>/workflow-reviewers-under-brief-and-second-launch.ndjson`,
and its run files.

---

## Recording 3: exiting Claude Code while a workflow is working

**Purpose.** Records the client exiting while a workflow of three subagents is
still running, one subagent finished and two having made a tool call. It
unblocks four scenarios (D519 outline, D520, the exit rows of D540 and D543).

The script has one fast subagent and two slow ones. The fast one finishes
within seconds. The slow ones each start a 90 second `sleep`, which is their one
tool call, and are still in it when you exit.

1. Directory and hook kit:

   ```bash
   cd ~/scratch/tc-recordings/rec3
   ```

   Run `~/scratch/tc-recordings/setup-recording.sh .` here. Start Claude Code: `claude --model haiku --permission-mode bypassPermissions`

2. Paste:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else. After you start it, do not call any more
   tools and do not wait for it.

   ```js
   export const meta = { name: 'wexit', description: 'one subagent finishes, two are still working', phases: [{ title: 'Run' }] }
   const r = await parallel([
     () => agent('Run the Bash command `echo quick`, then reply with only the word quick.', { label: 'fast', phase: 'Run', model: 'haiku' }),
     () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow1.', { label: 'slow1', phase: 'Run', model: 'haiku' }),
     () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow2.', { label: 'slow2', phase: 'Run', model: 'haiku' }),
   ])
   return r
   ```
   ````

3. The moment to act. Do not exit yet. In a second terminal, in the same
   scratch directory, run the watcher (it is written out under "The watcher"
   below):

   ```bash
   ~/scratch/tc-recordings/ready.sh .
   ```

   It prints one line a second and stops with `ACT NOW` (and a bell) when one
   workflow subagent has stopped and two have started their pause. If it says
   `TOO LATE`, the slow ones finished: start again.
   - Do not count `SubagentStop` files by hand. Claude Code also sends a
     `SubagentStop` with no agent type for its own small helpers (one after
     each of the main agent's turns), so a plain count reads 2 or 3 at the
     right moment, and a leftover check session in `dump` adds more (found on
     the first try of this recording, 2026-11-21). The watcher counts only
     stops whose `agent_type` is `workflow-subagent`.
   - A slow subagent may read `pause.sh` before it runs it. That is one more
     call and does no harm.
   - You can also watch it in Claude Code: type `/workflows`, look at the list of
     agents (one marked finished, two still running a Bash tool), then press
     Escape to go back. Do not press `x` in that view: it stops the run. How the
     view marks a finished agent is not recorded (**first try is a probe**); the
     watcher is the reliable check. The earlier terminal session
     (the owner's kit) used this view to select one agent and stop it with
     `x`; here you only look.
   - You have about 80 seconds from the launch. It normally takes under 15.
4. At that moment, quit: type `/exit` and press Enter. Claude Code shows a
   confirmation prompt, because subagents are still running. It reads "Background
   work is running. The following will stop when you exit:", lists the
   workflow and the two shells, and offers three choices: "1. Exit and stop
   tasks", "2. Move to background and exit", "3. Stay" (Claude Code 2.1.330).
   Choose 1 for this recording. Choice 2 is a different ending (the session
   leaves the terminal and its work goes on): record it as its own variant,
   in its own directory (`rec3b`), the same way, and wait three minutes after
   the exit before joining, since events may keep arriving. (Seen by the owner on 2026-11-21; the recording then ends with `SessionEnd`,
   reason `prompt_input_exit`, and no stop for the two slow subagents.) Do not press Ctrl+C: that is a different
   kind of exit.
5. Join the files (see "Collect and scrub"). The `sleep`s end
   by themselves; any later events still belong to the session, so wait about
   100 seconds after the exit before you join, and then join once.

**What a good result looks like.** The file ends with `SessionEnd` (reason
`prompt_input_exit` is what a typed `/exit` gave in the earlier terminal
recording). Before it, in order: three `SubagentStart`, one `SubagentStop` (the
fast subagent), and a `PreToolUse` for each of the two `sh pause.sh 90` calls with
no `PostToolUse` for them. Whether the two slow ones send a stop after the exit
is the thing the recording is for, so it is fine either way. There is no
completion notification.

**A failed attempt.** More than one `SubagentStop` before `SessionEnd`: you
waited too long (the slow ones finished). Fewer than two `sh pause.sh 90`
`PreToolUse`: you exited too soon. No `SessionEnd`: the process was killed, not
exited. Start again with a fresh directory (or delete `dump`).

**Where the file lands.** `tests/fixtures/claude-code-hooks/<claude version>/terminal-exit-with-workflow-running.ndjson`
and its run files. Say in the file's README row that it was typed at the
terminal.

---

## Recording 4: a `/clear` while subagents are working

**Purpose.** Records a `/clear` typed while workflow subagents that have each
made a call are still running, one having finished before it, and a variant with
two `/clear`s. It unblocks three scenarios (D489 twice, D490).

It is the same script as recording 3 (one fast subagent, two slow). The
difference is that you type `/clear` instead of exiting, and then wait for the
workflow to end.

**Variant 4a: one `/clear`.**

1. Directory and hook kit:

   ```bash
   cd ~/scratch/tc-recordings/rec4a
   ```

   Run `~/scratch/tc-recordings/setup-recording.sh .` here. Start Claude Code: `claude --model haiku --permission-mode bypassPermissions`

2. Paste:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else. After you start it, do not call any more
   tools and do not wait for it.

   ```js
   export const meta = { name: 'wclear', description: 'one subagent finishes, two are still working when /clear is typed', phases: [{ title: 'Run' }] }
   const r = await parallel([
     () => agent('Run the Bash command `echo quick`, then reply with only the word quick.', { label: 'fast', phase: 'Run', model: 'haiku' }),
     () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow1.', { label: 'slow1', phase: 'Run', model: 'haiku' }),
     () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow2.', { label: 'slow2', phase: 'Run', model: 'haiku' }),
   ])
   return r
   ```
   ````

3. The moment to act: exactly as in recording 3, step 3. Wait until one
   `SubagentStop` and three subagent `PreToolUse` are in the dump (or `/workflows`
   shows one finished and two running). Then type `/clear` and press Enter.
4. In the new, empty conversation type `say hello` and press Enter. This ends
   one turn in the new session, so the client's `Stop` event lists the workflow
   still running (the owner's earlier probe did the same).
5. Wait for the workflow to finish (about 90 seconds after the launch; the
   earlier recording of this showed its result lands in the new session). When
   its result message appears, type `say hello` once more, then `/exit`.

**Variant 4b: two `/clear`s.** In `~/scratch/tc-recordings/rec4b`. Use the same
script, but with `sh pause.sh 110` for both slow subagents so there is time (change
the two `sh pause.sh 90` to `sh pause.sh 110`, and the name to `wclear2`). At the moment to
act, type `/clear`. Wait about 15 seconds. Type `/clear` again. In the new
conversation type `say hello`. Wait for the result message (about 110 seconds
after the launch), type `say hello` once more, then `/exit`. Prepare it with
`mkdir -p` as in recording 4a.

**What a good result looks like.** The file shows, for 4a: `SessionEnd` with
reason `clear`, then `SessionStart` with source `clear` and a new session id,
and later events of the subagents (their `SubagentStop`s and the workflow's
completion notification, as a user prompt) under the new session id. At the
time of the `/clear` one `SubagentStop` has been seen and two `sh pause.sh 90`
`PreToolUse` have no `PostToolUse` yet. In 4b: two `SessionEnd` reason `clear`,
two `SessionStart` source `clear`, three session ids in all.

**A failed attempt.** All three subagents had stopped before you typed `/clear`
(you were late), or fewer than two had started their call (you were early). The
`/clear` did not run (it was typed while Claude was answering, so it came in as
a message). The workflow's result never arrived in the cleared session. Delete
`dump` and run it again.

**Where the files land.** `tests/fixtures/claude-code-hooks/<claude version>/terminal-clear-with-subagents-running.ndjson`
and `terminal-two-clears-with-subagents-running.ndjson`, and their run files.

---

## Collect and scrub

Do this after each session, once.

1. Join the dump files into one `.ndjson`, in name order, in the scratch
   directory (the command is in "Switching recording on"):

   ```bash
   LC_ALL=C awk 1 dump/*.json > raw.ndjson
   ```

   One payload per line, nothing added.
2. Copy the client's run files (not for sessions that have none). They hold
   each workflow's journal and run record. The client keeps them under its
   project directory, in the configuration directory, in a folder named for the
   scratch path with every `/` turned into `-`:

   ```bash
   P=~/.claude/projects/$(echo ~/scratch/tc-recordings/rec3 | tr / -)
   ls $P/*/subagents/workflows/*/journal.jsonl $P/*/workflows/*.json
   ```

   The files to keep, for each session id `<S>` and run id `<R>`:
   `<S>/subagents/workflows/<R>/journal.jsonl` and `<S>/workflows/<R>.json`.
   Do not copy the agents' own transcripts (they hold your whole configuration).
3. Scrub. The earlier recordings changed only these five strings, always the
   same replacement for the same string, in this order (a longer string first,
   so a shorter one inside it does not break it):

   | Order | What it is | Becomes |
   | --- | --- | --- |
   | 1 | the client's folder name for the scratch path (the path with `/` turned into `-`) | `-probe-work` |
   | 2 | the scratch directory, the working directory | `/probe/work` |
   | 3 | your Claude Code configuration directory (usually `~/.claude`) | `/home/dev/.claude` |
   | 4 | your home directory | `/home/dev` |
   | 5 | your user name, as a whole word | `dev` |

   This `sed` does them in that order. Work on a copy; keep the raw file out of
   the repo. Set `D` to the scratch directory you used and `C` to your
   configuration directory (`$CLAUDE_CONFIG_DIR` if you set it, else `~/.claude`):

   ```bash
   D=$(cd ~/scratch/tc-recordings/rec3 && pwd)   # the scratch directory used
   C=${CLAUDE_CONFIG_DIR:-$HOME/.claude}
   scrub() {
     sed -e "s#$(echo "$D" | tr / -)#-probe-work#g" \
         -e "s#$D#/probe/work#g" \
         -e "s#$C#/home/dev/.claude#g" \
         -e "s#$HOME#/home/dev#g" \
         -e "s#\b$(id -un)\b#dev#g" "$1" > "$2"
   }
   scrub raw.ndjson rec3.ndjson
   # and each run file you keep, for example:
   # scrub <S>/workflows/<R>.json run-record.json
   ```

   Then the check. It must print nothing, for the recording and for each run
   file. If it prints a line, the scrub missed something: fix it before you go on.

   ```bash
   grep -n -e "$(id -un)" -e "$HOME" -e "$D" rec3.ndjson
   ```

   (Where your user name is a common word, for example `dev`, the check will
   also print harmless lines such as `/home/dev`. Look at each hit: the ones that
   are only the replacement strings are fine, anything else is not.)

   Do not change a payload any other way. Do not edit ids.

## Read it, then scan it

The repository is public. A recording holds text a model wrote (final
messages, tool output) and text from your own setup. Docket entry D577 says
every recording is read and scanned before it is committed. A path scrub alone
once missed an email address that a compaction summary quoted.

1. Read the whole file. Not a skim: every line. In particular read every
   `prompt`, `last_assistant_message`, `tool_response`, `error` and `content`
   field, and the first lines of the session (`InstructionsLoaded`,
   `SessionStart`). Look for:
   - your name, user name, machine name, an email address, a private project
     name, a token or key;
   - a path that still names your home or a real project;
   - a model telling you what it saw on your machine (a file listing, a
     setting).
2. Search for the usual suspects. This does not replace reading:

   ```bash
   grep -n -i -E "$(id -un)|$(hostname)|@[a-z0-9.-]+\.[a-z]+|/home/|/Users/|token|secret|key=" rec3.ndjson
   ```

   Every hit is either harmless (explain why in the README row) or gets the
   same replacement as above.
3. If you find something private you cannot scrub with a plain replacement,
   do not commit that recording. Send the line number (not the text) to the
   main session.

## Scan and commit

The repo's scan reads tracked files only, so it sees a recording only after it
is staged. Run it after `git add`.

```bash
cd <your checkout of treecontext-mcp>
mkdir -p tests/fixtures/claude-code-hooks/<claude version>/run-files/<recording name>
cp rec3.ndjson tests/fixtures/claude-code-hooks/<claude version>/<recording name>.ndjson
# copy the scrubbed run files under run-files/<recording name>/<S>/... (same layout as the other recordings)
git add tests/fixtures/claude-code-hooks/<claude version>/
npm run release-scan
```

Expected: the scan exits 0 and prints no finding. A finding names file and
line: fix that line the same way you scrubbed, `git add` again, scan again.

Then commit only the recordings, for example:

```bash
git commit -m "beta.5: recordings of a workflow's workers, reviewers, an exit and a /clear (Claude Code <version>)"
```

Do not edit `tests/fixtures/claude-code-hooks/README.md` or any test. The main
session adds the README rows (the version, the model, the build installed, and
what each file shows) and binds the scenarios. Send it the notes in the next
section.

## What to send back if something looks wrong

Send these, and not the recording itself if the reading step found private text:

1. Which recording and variant, and how many tries it took.
2. `claude --version`, `treecontext --version`, and the model.
3. Whether the hook kit worked (did `dump` hold files).
4. For 3 and 4: the counts from the moment-to-act check, and roughly how many
   seconds after the launch you exited or cleared.
5. The event names in order, without the text: for example
   `jq -r .hook_event_name rec3.ndjson | uniq -c` (**if `jq` is not installed,
   say so**).
6. The text of any error Claude Code showed, and what Claude did instead of the
   script (if it rewrote it).
7. Anything that surprised you: a prompt Claude Code asked, a view that looked
   different from this script.

Also tell the main session about any place where this script said
**first try is a probe** and you did something else.
