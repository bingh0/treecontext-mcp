# beta.5 read list: scenarios whose wording would change what they claim

All sixteen were approved by the owner on 2026-11-21 and applied in commit 03be6d8 (D788 to D791).

For the owner, 2026-11-20 (ruling D785). Nothing below has been changed in
the feature files. Each item shows where the scenario is, the sentence as it
stands, the sentence proposed, and one line on what the change means. Mark
each item yes or no. A "yes" lets the change be made; a "no" keeps the
scenario as it is.

Most of these scenarios cannot be tested yet because no recording of Claude
Code shows what they describe. The proposals change the words to match a
recording we already have. Where a new recording would test the scenario
as written, the item says so. Then you can choose to wait for the
recording.

Line numbers are those of the feature files after the charter commits of
2026-11-20.

---

## 1. A run the developer paused, in the packet after a /clear (D491, with ruling D749)

File: `features/journal-workflow-reading.feature`, lines 124 and 132 (the
scenario starts at line 121).

Present:

> And the journal last heard from any of the subagents of "r7" at 15:42,
> and the client's latest event gives the status word "paused" for it
>
> And the packet carries "paused" for "r7", marked as the client's word

Proposed:

> And the journal last heard from any of the subagents of "r7" at 15:42,
> and the client's latest event gives the status word "running" for it
>
> And the packet carries no status word for "r7"

What changes: the scenario no longer shows the packet passing on a word
like "paused". Every recording gives only "running", and the journal does
not store an open run's status word yet. Your ruling to pass on other
words (D749) stays, but it is not built and not tested.

Answer: yes

## 2. A read of a run the developer paused (D491)

File: `features/journal-workflow-reading.feature`, lines 156 and 158.

Present:

> Given the workflow run "r7" still open, paused by the developer, its
> subagent "agent-a09" having sent no stop and the journal last heard from
> it at 15:42
>
> Then the agent that reads the run sees "agent-a09" as "not yet ended",
> never "running", and the run last heard from at 15:42

Proposed:

> Given the workflow run "r7" still open after a /clear, the client listing
> it as running, its subagent "agent-a09" having sent no stop and the
> journal last hearing from it at its last tool call after the /clear
>
> Then the agent that reads the run sees "agent-a09" as "not yet ended",
> never "running", and the run last heard from at that call's moment

What changes: the run is one the client still lists as running, not one
the developer paused. This is the run in our recording of a real /clear.

Answer: yes

## 3. A handoff where every workflow subagent was briefed (D567, row 2 | 3 | 3 | 0)

File: `features/journal-workflow-reading.feature`, line 402 (the outline
starts at line 389).

Present:

> | 2 | 3 | 3 | 0 |   (two runs, three subagents, all three briefed, none
> left out)

Proposed:

> | 1 | 2 | 2 | 0 |   (one run, two subagents, both briefed, none left out)

What changes: the row still shows "all briefed, none left out", but with
one run. The handoff's line for each run is then shown for one run only.
Our only recording of briefed subagents is one run of two reviewers.

Answer: yes

## 4. A handoff of replies that are all structured (D568)

File: `features/journal-workflow-reading.feature`, lines 412 and 414.

Present:

> Given developer A's store holding the workflow run "r7" of 64 subagents,
> each ending with a structured reply, none under a brief
>
> Then the file A commits holds none of the 64 structured replies, and the
> tool's reply says 64 were left out

Proposed:

> Given developer A's store holding the workflow run "r7" of 8 subagents, 6
> of them ending with a summary, 2 of those a structured reply, none under
> a brief
>
> Then the file A commits holds neither of the 2 structured replies, and
> the tool's reply says 6 were left out

What changes: the run has 2 structured replies, not one from every
subagent. This is our recording with structured replies.

Answer: yes

## 5. A run's export that says how many replies it holds (D589)

File: `features/journal-workflow-reading.feature`, lines 418 to 421.

Present:

> Given the workflow run "r7" of 1 subagent, each with a summary, most of
> them structured replies
>
> (and the file and the reply speak of the 1 subagent's replies)

Proposed:

> Given the workflow run "r7" of 8 subagents, 6 with a summary, 2 of those
> structured replies
>
> Then the file written holds each of the 6 subagents' summaries, as any
> run's default export does
>
> And the tool's reply says the file holds 6 subagents' replies and that
> they can quote whatever those subagents saw

What changes: "most of them structured replies" becomes "2 of 6". At one
subagent the present sentence is not true: the recorded subagent ends with
a plain message.

Answer: yes

## 6. A workflow carried across a /clear (D489)

File: `features/journal-workflow-continuity.feature`, lines 23, 30 and 34
(the outline starts at line 21).

Present:

> Given a workflow whose run "r1" has <total> subagents, <finished>
> finished and <working> still working, launched by the main agent of the
> session "S1", each subagent with rows written before a /clear
>
> And an agent in the session "S2" ... sees the main agent's rows of the
> session "S1" from before the /clear, and the rows of each of the <total>
> subagents from before the /clear, each in its own lane
>
> | 1 | 0 | 1 |

Proposed:

> Given a workflow whose run "r1" has <total> subagents, <finished>
> finished and <working> still working, launched by the main agent of the
> session "S1"
>
> And an agent in the session "S2" ... sees the main agent's rows of the
> session "S1" from before the /clear, each in its own lane
>
> | 3 | 0 | 3 |

What changes: the scenario no longer checks the subagents' rows from
before the /clear, because in our recording they wrote none. Recording 4 of
the terminal script (a /clear while subagents that have each made a call
still run) would test the scenario as written. If you mark "no", the
scenario waits for that recording.

Answer: yes

## 7. A /clear does not end the subagents still working (D490)

File: `features/journal-workflow-continuity.feature`, lines 59 to 62.

Present:

> Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2"
> and "s3" still working with rows written in the session "S1"

Proposed:

> Given a workflow whose run "r1" has 3 subagents, all still working, with
> no row yet written in the session "S1"

(The two Thens follow it: 3 subagents still working, each with rows from
after the /clear only.)

What changes: as in item 6, no subagent has rows before the /clear, and
none has finished. Recording 4 would test the scenario as written.

Answer: yes

## 8. A /restart under a new session id (D603's second row, and D604)

File: `features/journal-workflow-continuity.feature`, line 282 (the D603
outline) and lines 287 and 289 (D604).

Present:

> | the new session id "S2" | with the session "S2" linked to "S1" as its
> continuation |
>
> When the developer runs /restart to apply an update of the client and
> the client resumes the session under the new session id "S2"
>
> And a reader of the store by plain SQL finds "S2" linked to "S1" as its
> continuation

Proposed:

> (the new-id row is removed)
>
> When the developer runs /restart to apply an update of the client and
> the client resumes the session under the same session id "S1"
>
> And a reader of the store by plain SQL finds the rows from before and
> after the restart under the session "S1"

What changes: Claude Code keeps the session id at a /restart. The journal
no longer claims to handle a /restart that changes the id.

Answer: yes

## 9. A relaunch with all replayed, and with none replayed (D524 rows 3 | 3 | 0 and 3 | 0 | 3)

File: `features/journal-workflow-continuity.feature`, lines 250 and 251
(the outline starts at line 236).

Present:

> | 3 | 3 | 0 |   (a stopped run of 3, all 3 replayed from saved results)
>
> | 3 | 0 | 3 |   (a stopped run of 3, none replayed, all 3 run again)

Proposed:

> Row 3 | 3 | 0 becomes a scenario of its own: "Given a workflow whose run
> "r1" of 3 subagents finished with all 3 ended with a summary, and is
> relaunched".
>
> Row 3 | 0 | 3 stays as it is, tested from the first part of our
> recording that relaunches twice, up to its first relaunch.

What changes: the "all replayed" case is a finished run that is relaunched,
not a stopped one. For "none replayed", the test uses only part of a
recording. Your yes also accepts that.

Answer: yes

## 10. A relaunch before any list, at a run of 1 (D616 row 1 | 0 | 1)

File: `features/journal-workflow-continuity.feature`, line 265 (the
outline starts at line 253).

Present:

> | 1 | 0 | 1 |

Proposed:

> | 3 | 0 | 3 |   (tested from the first part of the recording that
> relaunches twice, as in item 9)

What changes: the row is about three subagents, not one. The claim (each
unfinished subagent settled at the relaunch) is the same.

Answer: yes

## 11. A result that arrives after the stop was noticed (D610)

File: `features/journal-workflow-continuity.feature`, lines 203 to 206.

Present:

> Scenario: a result that arrives after the stop was noticed corrects the
> run to finished

Proposed:

> (the scenario is removed)

What changes: no recording shows a stopped workflow sending a result
later. If you mark "no", the scenario stays and is not tested until a
client is seen doing this.

Answer: yes

## 12. A subagent of a named type searches its role's earlier trail (D545)

File: `features/journal-workflow-reading.feature`, lines 270 to 273.

Present:

> Given the workflow run "r7" whose subagent "agent-a08" is of the agent
> type "tester"
>
> And an earlier tester subagent whose trail mentions "login form
> fixtures", ...
>
> Then the reply "agent-a08" receives carries the earlier tester's trail and
> the plan

Proposed:

> "tester" becomes "reviewer" in all three sentences.

What changes: only the role's name. To test the scenario, we still need a
second recording of a reviewer workflow in a later session (the earlier
trail). The terminal script's recording 2 gives it.

Answer: yes

## 13. The main agent's search points into a subagent's trail (D551)

File: `features/journal-workflow-reading.feature`, lines 291 to 298.

Present:

> Given the finished workflow run "r7" of 64 subagents
>
> (and a note, a summary and a reviewer's tool call that share the words
> "CSRF token mismatch")

Proposed:

> No change to the words. The scenario waits for a recording in which a
> subagent's summary and another subagent's tool output share a word that
> the main agent never writes.

What changes: nothing now. A "yes" means the scenario waits for that
recording. A "no" means you want the sentence changed to fit a recording
we already have. That would weaken the claim, because no recording has
that shared word.

Answer: yes

## 14. Rows written "in the same instant" (D560, with ruling D752)

File: `features/journal-workflows.feature`, lines 487, 493 and 506.

Present:

> ... "a1" makes <calls> tool calls in the same instant ...
>
> And the reader finds the <calls> rows of "a1" in that instant read back
> in the same order on every read
>
> And the reader sees both rows at 09:14:02, neither marked as before the
> other

Proposed:

> Lines 487 and 493: no change. "The same instant" means the moment the
> hook receives each event, which the test sets.
>
> Line 506: And the reader sees both rows at 09:14:02, each with the
> sequence number it was given at capture, and no claim that one of them
> happened before the other

What changes: your ruling of 2026-11-20 gives every row a sequence number
at capture (D752). The present line says neither row is marked as before
the other. The proposed line keeps that meaning: the number is the order
of capture, not a claim about which happened first. This pulls against the
rule that no order is made up between two agents' rows of one instant
(D560). Mark "no" if the sequence number should order rows within one
agent only.

Answer: yes

## 15. An archive file's name and a clock time in the outage scenarios (unit 9)

File: `features/journal-workflow-continuity.feature`, lines 587 and 589
(D592), and line 557 (D588).

Present:

> ... moved to the archive "archive-2026-11.db" to make room
>
> Then the agent sees that the captured tool calls of "r1" are archived, in
> "archive-2026-11.db"
>
> When the result arrives, the store can be written again at 11:30 with
> <lost> of the held events lost, ...

Proposed:

> ... moved to the archive "archive/workflow-run-r1.json" to make room
>
> Then the agent sees that the captured tool calls of "r1" are archived, in
> "archive/workflow-run-r1.json"
>
> When the result arrives, the store can be written again later with
> <lost> of the held events lost, ...

What changes: the archive name is the file the build writes for a
workflow run's calls (your ruling D755). Today the test does not check
the scenario's name against that file. "11:30" is the moment the
journal drains. That moment runs on the machine's real clock, so the test
cannot set it. The other clock times in these scenarios (10:00, 16:00,
10:02 to 10:07, 11:00) are set by the test and stay.

Answer: yes

## 16. The short refusal for a run that has already ended (ruling D760)

Not a scenario yet. This is the sentence the journal would give when
someone asks to close a workflow's run that has already ended:

> This workflow's run has already ended, and nothing was changed: a
> workflow's run is never closed by hand.

The refusal for a run still open stays as it is.

Answer: yes
