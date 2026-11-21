# beta.5 read list 3: what your recordings of 2026-11-21 show

Answered by the owner on 2026-11-21, "apply as recommended": each item as
its adversarial review recommended, applied as D803 to D811. A5's and A6's
claim that only 3 | 1 | 2 is recorded was wrong (D807): step A of the
2.1.327 recording terminal-clear-stop-restart holds all three working, so
the row 3 | 0 | 3 and D490's approved wording stay. A11's row stays, read
from the exit recording cut before its end event. B1, B2, C1 and C2 wait
for the recordings 2b, 1g and 1h; B3 needs no change; B4 is held and its
question deferred (D810).

For the owner, 2026-11-21 (D801). The builders bound scenarios to the
recordings you made on 2026-11-21. Where a scenario says something the
recordings do not show, it is listed here. Nothing below has been changed
in the feature files.

Each item gives the file and line, the sentence as it stands, the
sentence proposed, and one line on what the claim becomes. Answer each
item with yes or no, or by picking A or B where two choices are given.

Where the builder's proposed sentence was unclear or said less than it
could, I improved it. Those items say "(improved)".

---

## A. Exit and /clear (11 items)

One fact explains most of these. Claude Code records a tool call when the
call returns, not when it starts. So a subagent that is still inside its
first call when you exit or /clear has no row yet for that call. Your
recordings show this, and several scenarios assume rows that do not exist
yet.

Items A5 and A6 change two wordings you approved on 2026-11-20 (read
list 1, items 6 and 7). Those were written before these recordings
existed, and the recordings show a different shape.

### A1. An exit while subagents work: their calls (D519)

File: `features/journal-workflow-continuity.feature`, line 68.

Present:

> ... <finished> finished with a final message and <working> still working
> after 4 tool calls each, in the session "S1"

Proposed:

> ... <finished> finished with a final message and <working> still working,
> each inside a tool call that has not returned, in the session "S1"

What changes: the working subagents are inside one unfinished call, not
past four finished ones.

Answer: yes / no

### A2. An exit while subagents work: their lanes (D519) (improved)

File: `features/journal-workflow-continuity.feature`, line 75.

Present:

> And a reader of the store by plain SQL finds the lane of each of the
> <working> subagents holding its 4 tool calls and no summary row

Proposed:

> And a reader of the store by plain SQL finds the lane of each of the
> <working> subagents holding no tool call row, its one call never having
> returned, and no summary row

What changes: the lanes hold no call, because the call never finished.

Answer: yes / no

### A3. An exit with one subagent working (D519, row 1 | 0 | 1)

File: `features/journal-workflow-continuity.feature`, line 80.

Only the row 3 | 1 | 2 is recorded.

- A: remove the row 1 | 0 | 1. The outline then has one row, so it
  becomes a plain scenario at 3 | 1 | 2.
- B: keep the row and record an exit with one subagent working.

Answer: A / B

### A4. Across a /clear: what each lane holds (D489) (improved)

File: `features/journal-workflow-continuity.feature`, line 25.

Present:

> Then a reader of the store by plain SQL finds each of the <working>
> subagents with exactly one lane, holding its rows from before and after
> the /clear, in the order their events happened

Proposed:

> Then a reader of the store by plain SQL finds each of the <working>
> subagents with exactly one lane, holding its start from before the
> /clear and its call and its stop from after it, in the order their
> events happened

What changes: before the /clear a working subagent has only its start.
Its call and stop come after. It is still one lane.

Answer: yes / no

### A5. Across a /clear: the row 3 | 0 | 3 (D489)

File: `features/journal-workflow-continuity.feature`, line 34.

You approved 3 | 0 | 3 on 2026-11-20. The recording has one subagent
finished before the /clear, so only 3 | 1 | 2 is recorded.

- A: remove the row 3 | 0 | 3. The outline becomes a plain scenario at
  3 | 1 | 2.
- B: keep it and record a /clear with all three still working.

Answer: A / B

### A6. A /clear does not end the subagents still working (D490)

File: `features/journal-workflow-continuity.feature`, lines 59 to 62.

You approved "all still working" on 2026-11-20. The recording has 2 of
the 3 working, the third finished in the first session.

Present:

> Given a workflow whose run "r1" has 3 subagents, all still working, with
> no row yet written in the session "S1"
>
> (and "the 3 subagents" in the When and both Thens)

Proposed:

> Given a workflow whose run "r1" has 3 subagents, 2 of them still
> working, with no row yet written in the session "S1"
>
> (and "the 2 subagents" in the When and both Thens)

What changes: the claim is about 2 working subagents, not 3.

Answer: yes / no

### A7. Two /clears: who is still working (D489)

File: `features/journal-workflow-continuity.feature`, line 39.

Present:

> Given a workflow whose run "r1" has 3 subagents "s1", "s2" and "s3"
> still working in the session "S1"

Proposed:

> Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2"
> and "s3" still working in the session "S1"

What changes: one subagent finished before the first /clear.

Answer: yes / no

### A8. Two /clears: what they write in between (D489)

File: `features/journal-workflow-continuity.feature`, line 40.

Present:

> When the developer types /clear twice, starting the session "S2" and
> then "S3", the 3 subagents write rows in each session, and the
> workflow's result arrives in the session "S3"

Proposed:

> When the developer types /clear twice, starting the session "S2" and
> then "S3", the 2 subagents still working write nothing in the session
> "S2" and finish in the session "S3", and the workflow's result arrives
> in the session "S3"

What changes: nothing is written in the middle session. The two working
subagents finish in the third session.

Answer: yes / no

### A9. Two /clears: what each lane holds (D489) (improved)

File: `features/journal-workflow-continuity.feature`, line 41.

Present:

> Then a reader of the store by plain SQL finds each of "s1", "s2" and
> "s3" with exactly one lane, holding its rows from the sessions "S1",
> "S2" and "S3", in the order their events happened

Proposed:

> Then a reader of the store by plain SQL finds each of "s1", "s2" and
> "s3" with exactly one lane, holding its rows from every session it
> wrote in, in the order their events happened

What changes: a lane holds rows only from the sessions in which that
subagent actually wrote. It is still one lane across all three
sessions.

Answer: yes / no

### A10. The packet's word for an open run (D489)

File: `features/journal-workflow-continuity.feature`, line 27.

Present:

> ... names the run "r1" as still going, with <total> subagents ...

Proposed:

> ... names the run "r1" as still open, with <total> subagents ...

What changes: only the word. The packet prints "still open", and "still
going" would claim the journal knows work is happening.

Answer: yes / no

### A11. A killed session: the row 3 | 1 | 2 (D528)

File: `features/journal-workflow-continuity.feature`, line 135.

Your kill recording has all three subagents working (the row 3 | 0 | 3).
No recording has a kill with one subagent finished.

- A: remove the row 3 | 1 | 2. The outline becomes a plain scenario at
  3 | 0 | 3.
- B: keep it and record a kill with one subagent finished first.

Answer: A / B

---

## B. Reviewers under a brief (4 items)

Here the choice is between changing the words and making one more
recording.

The main session recommends one new recording:

- a brief under the run "login-rework" and the key "login-form";
- three checkpoints written under it first;
- then a launch of one reviewer and two default subagents.

That one recording would let items B1, B2 and B3 stand as written. The
rewordings below are the alternative if you would rather not record.
Item B4 is separate: it needs either a smaller number in its words or a
recording of its own.

### B1. The size of the launch (D499, D500)

File: `features/journal-workflow-briefs.feature`, lines 23 to 25 and 48,
and the outline rows at lines 77, 79 and 80.

Present:

> a workflow launch whose script starts 1 subagent of the type "reviewer"
> and 2 subagents of the type "workflow-subagent"
>
> When the workflow's 3 subagents are registered
>
> Then an agent that reads the workflow's run sees 3 subagents listed,
> the reviewer among them
>
> rows | 1 | 2 | 3 | 3 |, | 1 | 2 | 3 | 1 | and | 1 | 2 | 3 | 64 |

Your recording's first launch has 2 reviewers and 2 default subagents.
Its second launch has 1 reviewer and nothing else.

- A: make the recommended recording. These sentences stay as they are.
- B: reword to the recording. The launch starts 2 reviewers and 2
  default subagents, there are 4 subagents, and "the reviewers among
  them". The three rows become the recorded launches, 2 | 2 | 4 and
  1 | 0 | 1. The row at checkpoint 64 goes, being an extreme size.

Answer: A / B

### B2. The key the checkpoints are written under (D500, D549)

File: `features/journal-workflow-briefs.feature`, lines 43, 89 and 91.

Present:

> And the harness looking up the key "login-form" receives checkpoint
> number 4, superseding number 3
>
> And the harness looking up the key "login-form" receives <count>
> checkpoints in effect, numbered <first> to <last>, no number written
> twice
>
> And the line beside the workflow's result <naming>

In your recording, each reviewer wrote its checkpoint under the run
"wrev" and the key "review". A replay cannot move a checkpoint to
"login-form".

- A: make the recommended recording. These sentences stay as they are.
- B: reword "login-rework" and "login-form" to "wrev" and "review" in
  these scenarios.

Answer: A / B

### B3. The first launch's legs (D499) (improved)

File: `features/journal-workflow-briefs.feature`, line 34.

Present:

> Then an agent that reads the run "login-rework" sees the first leg
> beside the first launch's run and the second leg beside the second
> launch's run

Proposed:

> Then an agent that reads the run "login-rework" sees each leg of the
> first launch beside the first launch's run and the leg of the second
> launch beside the second launch's run

What changes: your first launch has two reviewer legs, and the test
checks both. The proposed words claim both.

Answer: yes / no

### B4. 64 reviewers sent back once (D549)

File: `features/journal-workflow-briefs.feature`, lines 99 to 103.

Present:

> Given a workflow launch of 64 subagents of the type "reviewer" ...
>
> When each of the 64 reviewers first stops with no checkpoint written,
> then writes a checkpoint and stops ...

64 is an extreme size, and no recording has a reviewer that stops before
writing its checkpoint.

- A: record one reviewer told not to write a checkpoint, so it is sent
  back once. The scenario is then reworded to 1 reviewer.
- B: leave the scenario as it is, held and untested.

Answer: A / B

---

## C. Workers started by a workflow's subagents (5 items)

Your recordings have 1 or 2 subagents, and every one of them starts a
worker. A ruling of yours (D664) does not let a test repeat a recorded
subagent to make more of them, so the sizes must come from a recording.

One more recording would let items C1 and C2 stand as written: three
default subagents where only the second starts one worker, and a second
take where it starts two. Otherwise the rewordings below fit what you
recorded.

### C1. A worker makes the run read as a tree (D507)

File: `features/journal-workflow-briefs.feature`, lines 219 to 224.

Present:

> Given a workflow of 3 default subagents whose second subagent starts 1
> headless worker ...
>
> And the agent sees 4 lanes, 3 marked subagent and 1 marked worker, the
> worker listed under the second subagent and naming it as its starter
> ...

(and "the second subagent" in two more Thens)

Proposed:

> Given a workflow of 1 default subagent that starts 1 headless worker ...
>
> And the agent sees 2 lanes, 1 marked subagent and 1 marked worker, the
> worker listed under the subagent and naming it as its starter ...

(and "the subagent" for "the second subagent" throughout)

What changes: with one subagent, the scenario no longer shows that the
worker is placed under the right subagent among several.

- A: make the recording. The scenario stays as it is.
- B: reword as proposed.

Answer: A / B

### C2. The line counts workers apart from subagents (D507) (improved)

File: `features/journal-workflow-briefs.feature`, lines 229, 232 and 236
to 238.

Present:

> Given a workflow of <subagents> default subagents, one of which starts
> <workers> headless workers through `treecontext run` and waits for them
>
> And an agent that reads the workflow's run sees the <workers> workers
> listed under the subagent that started them
>
> rows | 3 | 1 |, | 1 | 1 |, | 3 | 2 |

Proposed:

> Given a workflow of <subagents> default subagents that between them
> start <workers> headless workers through `treecontext run` and wait for
> them
>
> And an agent that reads the workflow's run sees each of the <workers>
> workers listed under the subagent that started it
>
> rows | 1 | 1 |, | 2 | 2 |, | 2 | 5 |

What changes: the sizes become the recorded ones. With two subagents
each starting workers, every worker must sit under its own starter.

- A: make the recording. The scenario stays as it is.
- B: reword as proposed.

Answer: A / B

### C3. A chain of workers (D530)

File: `features/journal-workflow-briefs.feature`, lines 249 to 258.

Present: an outline with the rows depth 2 and depth 3.

Proposed: a plain scenario at depth 2:

> Scenario: a chain of 2 workers under one workflow subagent reads as a
> tree 2 levels deep
>
> Given a workflow subagent "agent-a2" that starts a headless worker, that
> worker starting the next, 2 workers in all
>
> ...
>
> And the agent sees the first worker under "agent-a2" and worker number
> 2 under worker number 1

What changes: the recording holds a chain of 2, so the claim for a chain
of 3 goes.

Answer: yes / no

### C4. A worker that outlived its workflow (D530, D633)

File: `features/journal-workflow-briefs.feature`, lines 269 to 275.

Present: one scenario with two workers under "agent-a2", one finishing
with "lint clean" and one whose process exits without a summary.

Proposed: two scenarios, each with the one worker your recording has:

> (a) Given a closed workflow run whose worker under "agent-a2" reads
> "not yet ended", on this host. When the worker finishes with its last
> output "lint clean". Then the agent sees the worker under "agent-a2"
> with its summary "lint clean", no longer reading "not yet ended".
>
> (b) Given the same. When the worker's process exits without a summary
> and the status call next reads the registry on this host. Then the
> agent sees the worker no longer reading "not yet ended", and a reader
> of its registration finds it retired as a phantom, with the moment it
> was noticed, the status call as what noticed it, and no summary row and
> no exit time.

What changes: nothing is claimed beyond what one worker shows. The two
endings are tested apart.

Answer: yes / no

### C5. A question: where a worker's parent came from (D531)

File: `features/journal-workflow-briefs.feature`, lines 284 and 288.

The scenario says the worker's registration holds its declared parent
"unchanged and marked declared". The parent and its session are kept
unchanged, as the ticket declared them. But for the row with the session
"s1", the registration records the parent as having come from the hook,
because the hook registered that session.

Is it enough that the declared parent is kept unchanged? Or must the
registration also say that the parent was declared?

- A: enough as built. The sentence reads "finds <declared> as its
  parent, unchanged, as the ticket declared it".
- B: it must say declared. This needs a build change, and the sentence
  stays as it is.

Answer: A / B
