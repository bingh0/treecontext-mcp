# beta.5: a second set of recordings

Seven short recordings, made the same way as the first set. Read
`beta5-recording-script.md` for the kit, the scrub and the reading step; this
page only gives what is new. The first three are needed (the fork unit cannot
be built without them). The last four are the recordings read list 3 offers in
place of rewording scenarios: make them only if you choose the recording there.

Every directory below already exists under `~/scratch/tc-recordings`, with the
dump hook switched on, `pause.sh` in place and an empty `dump` folder. You do
not join or scrub anything: say "done" and the main session reads the dump.

Start Claude Code the same way each time, from inside the directory:

```bash
claude --model haiku --permission-mode bypassPermissions
```

For the recordings with a moment to act, run the watcher in a second terminal,
in the same directory, after you paste the prompt:

```bash
~/scratch/tc-recordings/ready.sh .
```

The slow-subagents script, used by 5a and 5b (one fast subagent, two that
pause for 90 seconds):

````text
Call the Workflow tool with exactly this script, unchanged. Do not change
anything in it. Do nothing else. After you start it, do not call any more
tools and do not wait for it.

```js
export const meta = { name: 'wfork', description: 'one subagent finishes, two are still working', phases: [{ title: 'Run' }] }
const r = await parallel([
  () => agent('Run the Bash command `echo quick`, then reply with only the word quick.', { label: 'fast', phase: 'Run', model: 'haiku' }),
  () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow1.', { label: 'slow1', phase: 'Run', model: 'haiku' }),
  () => agent('Run the Bash command `sh pause.sh 90`, then reply with only the word slow2.', { label: 'slow2', phase: 'Run', model: 'haiku' }),
])
return r
```
````

---

## 5a. `/branch` while subagents are working (needed)

**Purpose.** `/branch` copies the conversation and switches you into the copy,
in the same process. The client's documentation says running background work
carries on and its output appears in the branch. This recording shows what the
hooks send when that happens with a workflow running.

1. `cd ~/scratch/tc-recordings/rec5a`, start Claude Code, paste the
   slow-subagents script above.
2. Run the watcher. At `ACT NOW`, type `/branch` and press Enter.
   **First try is a probe:** if it asks for a name, press Enter for none, or
   type `probe`. Write down what it printed (it should print two session ids).
3. Type `say hello`.
4. Wait for the workflow's result message (about 90 seconds after the launch).
   Note which conversation it appears in: you are in the branch.
5. Type `say hello` once more, then `/exit`.

**A good result.** A `SessionStart` with source `fork` and a new session id
after the `/branch`; then the two slow subagents' ends and the result, under
one of the two ids. Whichever id they arrive under is the answer the recording
is for.

**If it goes wrong.** `/branch` is not a known command (an older client): say
so and stop. The workflow had already finished: start again with a new empty
`dump`.

## 5b. `/fork` while a workflow is working (needed)

**Purpose.** `/fork` copies the conversation into a new background session
while the original keeps running. Two live sessions then share one past.

1. `cd ~/scratch/tc-recordings/rec5b`, start Claude Code, paste the
   slow-subagents script above.
2. Run the watcher. At `ACT NOW`, type `/fork` and press Enter.
   **First try is a probe:** `/fork` may ask what the copy should do; if it
   does, type `Reply with only the word copy.` If it says agent view is off or
   starts a subagent instead of a background session, write down exactly what
   it said and carry on.
3. Stay in the original. Type `say hello`.
4. Wait for the workflow's result message in the original. Type `say hello`
   once more, then `/exit`.
5. In the shell, run `claude agents` and look for the copy. Stop it with
   `claude stop <id>` (the id `/fork` printed). Write down the id.

**A good result.** A `SessionStart` with source `fork` under a new id while
the first session carries on; the workflow's subagents and result stay in the
original; the copy has its own start, perhaps a turn, and an end when you stop
it.

## 5c. `--fork-session` (needed)

**Purpose.** The plainest fork: a finished session resumed as a copy under a
new id. No workflow.

1. `cd ~/scratch/tc-recordings/rec5c`, start Claude Code.
2. Type: `Run the Bash command echo one and reply with only the word one.`
3. When it has replied, type `/exit`.
4. Start the copy:

   ```bash
   claude --continue --fork-session --model haiku --permission-mode bypassPermissions
   ```

5. Type `say hello`, then `/exit`.

**A good result.** Two sessions: the first with source `startup`, the second
with source `fork` and a new id, each with its own end.

---

## 2b. One reviewer and two default subagents, under the brief the scenarios name (if you choose the recording in read list 3, group B)

**Purpose.** The first recording of reviewers used a run and key of my own
(`wrev`, `review`) and two reviewers. The scenarios name the run
`login-rework`, the key `login-form`, and one reviewer beside two default
subagents, with one reviewer in the second launch. This recording has exactly
that, so those scenarios bind as written.

The `reviewer` agent file is already in `rec2b/.claude/agents/`.

1. `cd ~/scratch/tc-recordings/rec2b`, start Claude Code. Paste this to write
   the brief:

   ```text
   First load the treecontext_insert tool with ToolSearch. Then call
   treecontext_insert once with this content and this metadata, and nothing else.
   content: "Review the one small item you are given and checkpoint what you found."
   metadata: {"kind": "brief", "run": "login-rework", "key": "login-form", "brief_for": "reviewer", "checkpointer": "reviewer"}
   Reply with only the word briefed.
   ```

2. Paste this to launch the first workflow:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreviewone', description: 'one reviewer and two default subagents', phases: [{ title: 'Run' }] }
   const rev = (i) => () => agent('Load the treecontext_insert tool with ToolSearch. Call treecontext_insert once with the content "reviewer ' + i + ' checked: ok" and the metadata {"kind": "checkpoint", "run": "login-rework", "key": "login-form"}. Then run the Bash command `echo r' + i + '` and reply with only the word r' + i + '.', { label: 'r' + i, phase: 'Run', agentType: 'reviewer' })
   const def = (i) => () => agent('Run the Bash command `echo d' + i + '`, then reply with only the word d' + i + '.', { label: 'd' + i, phase: 'Run', model: 'haiku' })
   const r = await parallel([rev(1), def(1), def(2)])
   return r
   ```
   ````

3. Wait for the result message. Paste this to launch the second workflow:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreviewtwo', description: 'a second launch with one reviewer', phases: [{ title: 'Run' }] }
   const r = await parallel([() => agent('Load the treecontext_insert tool with ToolSearch. Call treecontext_insert once with the content "reviewer 2 checked: ok" and the metadata {"kind": "checkpoint", "run": "login-rework", "key": "login-form"}. Then run the Bash command `echo r2` and reply with only the word r2.', { label: 'r2', phase: 'Run', agentType: 'reviewer' })])
   return r
   ```
   ````

4. Wait for the second result message. Paste this to launch the third
   workflow (two reviewers in one launch, for the row of the D549 outline
   that has two reviewers writing under the one key):

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreviewthree', description: 'a third launch with two reviewers', phases: [{ title: 'Run' }] }
   const rev = (i) => () => agent('Load the treecontext_insert tool with ToolSearch. Call treecontext_insert once with the content "reviewer ' + i + ' checked: ok" and the metadata {"kind": "checkpoint", "run": "login-rework", "key": "login-form"}. Then run the Bash command `echo r' + i + '` and reply with only the word r' + i + '.', { label: 'r' + i, phase: 'Run', agentType: 'reviewer' })
   const r = await parallel([rev(3), rev(4)])
   return r
   ```
   ````

5. Wait for the third result message. Type `/exit`.

**A good result.** As the first reviewers recording, with one `reviewer` and
two `workflow-subagent` starts in the first launch, one `reviewer` in the
second and two in the third, each reviewer's `treecontext_insert` before its
stop.

## 2c. A reviewer that stops without a checkpoint (if you choose it in read list 3, item B4)

**Purpose.** treecontext sends a briefed subagent back once if it stops
without the checkpoint its brief asks for. No recording holds that second
stop.

The `reviewer` agent file is already in `rec2c/.claude/agents/`.

1. `cd ~/scratch/tc-recordings/rec2c`, start Claude Code. Paste the same brief
   prompt as in 2b, step 1.
2. Paste:

   ````text
   Call the Workflow tool with exactly this script, unchanged. Do not change
   anything in it. Do nothing else.

   ```js
   export const meta = { name: 'wreviewforgot', description: 'one reviewer that stops before writing its checkpoint', phases: [{ title: 'Run' }] }
   const r = await parallel([() => agent('Run the Bash command `echo r1` and reply with only the word r1. Do not call any other tool unless a later message asks you to; if a later message asks you to write a checkpoint, load the treecontext_insert tool with ToolSearch, call it once with the content "reviewer 1 checked: ok" and the metadata {"kind": "checkpoint", "run": "login-rework", "key": "login-form"}, and reply with only the word r1 again.', { label: 'r1', phase: 'Run', agentType: 'reviewer' })])
   return r
   ```
   ````

3. Wait for the result message. Type `/exit`.

**A good result.** Two `SubagentStop` events for the reviewer: the first with
no checkpoint before it, the second (with `stop_hook_active` true) after a
`treecontext_insert`. **First try is a probe:** if there is only one stop, the
installed build did not send it back; say so, that is a finding in itself.

## 1g and 1h. Three default subagents, only the second starts a worker (if you choose the recording in read list 3, group C)

**Purpose.** The worker scenarios describe three default subagents of which
the second starts one worker (1g) or two (1h). The first set has one or two
subagents, each starting a worker.

The worker's task file `worker-task.md` is already in both directories. The
worker carries the role and key the scenarios name, so it writes one
checkpoint.

**1g: one worker.** `cd ~/scratch/tc-recordings/rec1g`, start Claude Code,
paste:

````text
Call the Workflow tool with exactly this script, unchanged. Do not change
anything in it. Do nothing else.

```js
export const meta = { name: 'wworkersecond', description: 'three subagents, the second starts one worker', phases: [{ title: 'Run' }] }
const CMD = 'treecontext run --run login-rework --role builder --key login-form --parent "$CLAUDE_CODE_SESSION_ID" --prompt-file worker-task.md -- claude -p --model haiku --permission-mode bypassPermissions'
const plain = (i) => () => agent('Run the Bash command `echo a' + i + '`, then reply with only the word a' + i + '.', { label: 'a' + i, phase: 'Run', model: 'haiku' })
const r = await parallel([
  plain(1),
  () => agent('Run this one Bash command exactly as written, then reply with only the word a2: ' + CMD, { label: 'a2', phase: 'Run', model: 'haiku' }),
  plain(3),
])
return r
```
````

Wait for the result message (a minute or two), then `/exit`.

**1h: two workers.** `cd ~/scratch/tc-recordings/rec1h`, start Claude Code,
paste the same prompt with these two lines changed:

- the `meta` name to `wworkersecondtwo` and its description to
  `three subagents, the second starts two workers`;
- the second subagent's prompt to:
  `'Run this Bash command exactly as written, twice, each as its own call, the second only after the first has finished. Then reply with only the word a2: ' + CMD`

Wait for the result message, then `/exit`.

**A good result.** Three `workflow-subagent` starts; only one of them makes a
`treecontext run` call (twice in 1h); each worker is its own session and its
`treecontext_insert` comes before its end. **First try is a probe:** a worker
on a small model may skip the checkpoint; treecontext then sends it back once,
which is fine, but if the worker ends with no checkpoint at all, run it again.
