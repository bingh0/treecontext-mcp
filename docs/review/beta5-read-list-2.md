# beta.5 read list 2: rewordings for the owner's read

Answered by the owner on 2026-11-21 (D830): B3 no, the build fixed so a
subagent's note is never left out of its own lane (D802); every other item
as its adversarial review recommended, five of them with the review's
amended wording, B2 and B4 reworded to the fixed build. C1 to C3 are ruled
(D831, D832) and wait to be placed in journal-workflow-continuity.

For the owner, 2026-11-21 (rulings D792, D795 to D798 and D800). Nothing
below has been changed in the feature files. Each item gives the file
and line, the sentence as it stands, the sentence proposed, and one line
on what the change means. Mark each item yes or no. A "yes" lets the
change be made. A "no" keeps the scenario as it is.

Line numbers are those of the feature files at the charter commit of
2026-11-21.

---

## A. A subagent that starts while the store is locked (ruling 29, D792)

### A1. A leg that starts during an outage

File: `features/journal-legs.feature`, lines 250 and 255.

Present:

> Scenario: a leg through the hooks door that starts while the store is
> unreachable waits out the outage, and its start is written late
>
> And the store, once writable, holds the builder's first-moment row with
> the time its start happened, and carries no capture-gap marker at the
> builder's start

Proposed:

> Scenario: a leg through the hooks door that starts while the store is
> unreachable waits out the outage, and is recorded late as a plain
> subagent whose brief was not handed to it
>
> And the store, once writable, holds the builder as a plain subagent with
> no first-moment row, and a capture-gap marker at the builder's start
> saying its role had a brief in effect which was not handed to it

What changes: the scenario says what the build does. The start is kept,
but the brief never reached the subagent, and a gap row says so. Today's
words promise a first-moment row, and the build writes none.

Answer: yes, amended: "registered at the time its start happened" kept

### A2. A leg whose start and stop both come during an outage

File: `features/journal-legs.feature`, lines 381 and 385.

Present:

> Scenario: a leg whose start and stop wait out an outage stops unasked
> and its summary lands after its start
>
> And the store, once writable, holds the builder's first-moment row and
> then its summary row, in the order their events happened

Proposed:

> Scenario: a leg whose start and stop wait out an outage stops unasked,
> and its summary lands after the gap at its start
>
> And the store, once writable, holds no first-moment row for the builder,
> and its summary row after the capture-gap marker at its start, in the
> order their events happened

What changes: as in A1. There is no first-moment row. The summary still
lands, after the gap row that marks the start.

Answer: yes, amended: its Given and title name a subagent whose role has a brief

### A3. A named type with no brief (a new scenario)

File: `features/journal-legs.feature`, a new scenario after line 255.

Present: none.

Proposed:

> Scenario: a subagent of a named type with no brief in effect that starts
> while the store is unreachable is recorded late with no gap
>
> Given no brief row for the builder role
>
> And a store that is locked for longer than the hook's time budget
>
> When a builder subagent starts
>
> Then the store, once writable, holds the builder as a plain subagent,
> and carries no capture-gap marker at the builder's start

What changes: this adds a claim the build already holds. When there was
no brief to miss, no gap row is written.

Answer: yes

---

## B. Identical calls and identical notes (rulings 14, 16 and 33; D751, D796)

### B1. A subagent that makes the same call twice (D509)

File: `features/journal-workflows.feature`, line 88.

Present:

> And the reader finds one row for that call in the main agent's lane and
> one in the lane of "a1"

Proposed:

> And the reader finds one row for that call in the main agent's lane and
> two in the lane of "a1", each with its own call id

What changes: a call that carries its own id from the client is never
folded into an earlier identical call (ruling 14), so "a1"'s second
reading of the file is a row of its own.

Answer: yes, amended: line 87 reads "a row for that call in each of the <subagents> subagents' lanes"

### B2. Subagents writing the same note (D511)

File: `features/journal-workflows.feature`, lines 103 and 105.

Present:

> Given a workflow of <subagents> subagents, each of which writes a note to
> the journal with the identical text "no issues found"
>
> And the subagent "a1" inserts the note "no issues found" a second time

Proposed:

> Given a workflow of <subagents> subagents, each of which writes a note to
> the journal with the identical text "no issues found" while the journal
> cannot yet tell which subagent wrote it
>
> And the subagent "a1" inserts the note "no issues found" a second time,
> once the journal has confirmed that "a1" wrote the first

What changes: the scenario names the moment that decides the count. While
the writer is still a guess, each note is a row of its own (ruling 16).
Once "a1" is confirmed as the writer, its repeated note folds into its
first, so "a1"'s lane still holds one row.

Answer: reworded to the fixed build (D802)

### B3. A second subagent's note after the first is confirmed (D512, and the first edge of ruling 33)

File: `features/journal-workflows.feature`, line 131.

Present:

> Given the workflow subagent "a1" whose lane holds the note "no issues
> found"

Proposed:

> Given the workflow subagent "a1" whose lane holds the note "no issues
> found", the journal not yet having confirmed that "a1" wrote it

What changes: this keeps the scenario true as built. Under the first edge
you accepted, two subagents' identical notes stay two rows only while the
first writer is a guess. Once "a1" is confirmed, an identical note from
"a2" is folded into "a1"'s row, and "a2"'s lane holds none. That pulls
against D511 and D512, which put every subagent's note in its own lane.
Mark "no" if a confirmed writer should not take another lane's note.

Answer: no: the build is fixed (D802), the scenario stands as written

### B4. Agent-tool subagents and the main agent writing the same note (D537)

File: `features/journal-workflows.feature`, lines 119 and 120.

Present:

> When each subagent and the main agent inserts a note with the identical
> text "no issues found"
>
> And the main agent inserts the note "no issues found" a second time

Proposed:

> When each subagent and the main agent inserts a note with the identical
> text "no issues found" while the journal cannot yet tell which agent
> wrote it
>
> And the main agent inserts the note "no issues found" a second time,
> once the journal has confirmed that the main agent wrote the first

What changes: the same as B2, for subagents the Agent tool started. A
writer the journal cannot tell apart ("ambiguous") counts as a guess too
(the second edge).

Answer: reworded to the fixed build (D802)

### B5. A file imported twice (a new scenario, the third edge of ruling 33)

File: `features/journal-workflows.feature`, a new scenario after the one
at line 130.

Present: none.

Proposed:

> Scenario: a file of notes with no ids imported twice lands once, even
> over a note whose writer is still a guess
>
> Given a store holding the note "no issues found" written by a workflow
> subagent, the journal not yet having confirmed who wrote it
>
> And a file holding the note "no issues found" with no id
>
> When the file is imported twice
>
> Then a reader of the store by plain SQL finds one row holding "no
> issues found"

What changes: this adds the third edge as a claim. An import without ids
folds into a guessed row, so importing the same file again adds nothing.

Answer: yes

---

## C. The field check (ruling 34, D797; D570 and D571)

### C1. A finding clears (a new scenario)

File: `features/journal-workflow-continuity.feature`, a new scenario
after line 623 (after the scenarios of D570).

Present: none.

Proposed:

> Scenario: a finding clears once its signal is seen working again, and
> the doctor says when it was last seen broken and when it was seen working
>
> Given a finding that a launch's result carries no run id, last seen
> broken at 10:00
>
> When a later launch's result carries its run id at 10:05, and the
> developer runs the doctor
>
> Then the developer running the doctor sees that the assumption that the
> launch's result carries the run's id looked broken, last seen broken at
> 10:00, and was seen working again at 10:05, with no warning for it

What changes: this adds a claim the build holds. A finding no longer
stays for good once its signal works again. The README's "Workflow runs"
doctor row already says so.

Answer: yes (ruled, D831; placement waits)

### C2. A tie does not clear (a new scenario)

File: `features/journal-workflow-continuity.feature`, after C1.

Present: none.

Proposed:

> Scenario: a finding seen broken and working at the same moment does not
> clear
>
> Given a finding that a launch's result carries no run id, last seen
> broken at 10:00
>
> When a launch's result carrying its run id is seen at 10:00 too, and the
> developer runs the doctor
>
> Then the developer running the doctor sees that the assumption that the
> launch's result carries the run's id looks broken

What changes: when the two moments are the same, the finding stands.

Answer: yes (ruled, D831; placement waits)

### C3. The sign of two notifications in one message never clears (a new scenario)

File: `features/journal-workflow-continuity.feature`, after C2.

Present: none.

Proposed:

> Scenario: the sign that a message held more than one task notification
> never clears
>
> Given a finding that a message appeared to hold more than one task
> notification
>
> When later messages each hold one notification, and the developer runs
> the doctor
>
> Then the developer running the doctor still sees that a message appears
> to hold more than one task notification, since the moment the journal
> first saw it

What changes: one notification in a later message does not show that
none was lost, so this sign stays.

Answer: yes (ruled, D831; placement waits)

### C4. The rulings behind them (D570, D571)

File: `features/DOCKET.md`, the chain of D570 (its last restatement is
D713) and D571.

Present (D713, in part):

> the doctor and the status each say which assumption looks broken, since
> the moment the journal first saw it, and on which version of the client
> it was seen

Proposed: the same, followed by:

> a finding clears once the signal it is about is seen working again
> later than it was last seen broken, a tie not clearing it, and the
> doctor then says when it was last seen broken and when it was seen
> working; the sign that a message appears to hold more than one task
> notification never clears

D571, the failure it guards against, gains:

> or a finding that stays a warning after its signal works again, or one
> that clears and hides when it was broken

What changes: the rulings say what C1 to C3 test.

Answer: yes, amended: the never-clearing sign is excepted in D571 (D832)

---

## D. The count line at the end of a search (ruling 35, D798; D556, D554, D748)

### D1. The count line's outline (D556)

File: `features/journal-workflow-reading.feature`, lines 324 and 333 to
335.

Present:

> Given a store holding <nosummary> subagent lanes that have no summary,
> <notended> of them not yet ended, among lanes that have one
>
> | 0 | 0 | that no lane lacks a summary, and nothing on how to list any |
>
> | 3 | 3 | 3 lanes have no summary, 3 of them not yet ended, and how to
> list them |
>
> | 349 | 3 | 349 lanes have no summary, 3 of them not yet ended, and how
> to list them |

Proposed:

> Given a session whose chain holds <nosummary> subagent lanes that have
> no summary, <notended> of them not yet ended, among lanes that have one
>
> | 0 | 0 | that no subagent lane of this session's chain lacks a
> summary, and nothing on how to list any |
>
> | 3 | 3 | 3 subagent lanes of this session's chain have no summary, 3
> of them not yet ended, and how to list them, the list reaching the
> whole store |
>
> | 349 | 3 | 349 subagent lanes of this session's chain have no summary,
> 3 of them not yet ended, and how to list them, the list reaching the
> whole store |

What changes: the line counts only the lanes of this session and the
sessions it continues, as you ruled (D748), in the words the build
prints. Asking for the list can still reach the whole store.

Answer: yes

### D2. A search that misses everywhere (D554)

File: `features/journal-workflow-reading.feature`, lines 356 and 359.

Present:

> And a store holding 349 subagent lanes that have no summary, 3 of them
> not yet ended
>
> And the main agent's search reply ends with the line counting 349 lanes
> with no summary and 3 not yet ended

Proposed:

> And a session whose chain holds 349 subagent lanes that have no
> summary, 3 of them not yet ended
>
> And the main agent's search reply ends with the line counting 349
> subagent lanes of this session's chain with no summary and 3 not yet
> ended

What changes: the same as D1. Two later scenarios (lines 371 and 384,
D590) also count "349 lanes" and are not reworded here.

Answer: yes, with the lines of D590 and D646 reworded too

---

## E. Sizes that restore what three titles claim (ruling 36, D800)

### E1. A short count (D573): no change possible yet

File: `features/journal-workflow-reading.feature`, the D573 scenario
"a read of a run of 1 launched subagent counts the 1 the journal saw
start, and says so".

None of the committed recordings holds a run whose journal saw fewer
starts than the client launched. A relaunch replays finished subagents
with no start event, but the run's starts across both launches are still
as many as its script asked for. So the scenario keeps 1 and 1, which
cannot show a short count. The recordings still being added as fixtures
were not read.

Answer: yes

### E2. A default subagent searches its own lane (D545)

File: `features/journal-workflow-reading.feature`, lines 250 to 252.

Present:

> Scenario: a default subagent in a workflow of 1 searches its own lane
> and its launch
>
> Given the workflow run "r7" of 1 default subagent, "agent-a05",
> launched under the main agent's plan "plan: wire the login form"

Proposed:

> Scenario: a default subagent in a workflow of 3 searches its own lane
> and its launch
>
> Given the workflow run "r7" of 3 default subagents, among them
> "agent-a05", launched under the main agent's plan "plan: wire the login
> form"

(With "login" reading "echo" in the scenario's searches and rows, the word
every lane of the recording `workflow-3-subagents-2-calls` holds, as the
scenario beside it already uses.)

What changes: at 1 subagent, "no row of any other subagent of r7" is
empty. At 3, the scenario shows the search leaving the run's other two
subagents out. The smallest recording that does this has 3.

Answer: yes, amended: the whole scenario, its plan "plan: echo each step" (D833)

### E3. A match only in a trail (D551)

File: `features/journal-workflow-reading.feature`, lines 283 and 284.

Present:

> Scenario: a match only in a trail of a run of 1 leaves breadcrumbs
> naming the 1 lane that holds it
>
> Given the finished workflow run "r7" of 1 subagent in which 1 subagent
> lane holds a tool call whose output mentions "CSRF token mismatch"

Proposed:

> Scenario: a match only in a trail of a run of 3 leaves breadcrumbs
> naming the 1 lane that holds it
>
> Given the finished workflow run "r7" of 3 subagents in which 1 subagent
> lane holds a tool call whose output mentions "second2"

(The recording `workflow-3-subagents-2-calls`: only the second subagent
echoes "second2", and no final message holds it. The launch's script
builds the word from parts, so the main agent's rows do not spell it.)

What changes: at 1 subagent, naming "the lane that holds it" picks from
one. At 3, the breadcrumb must name the right lane of three.

Answer: yes (D834)

### E4. A run's export (D589): already done

The read list of 2026-11-20 put this scenario at the recorded run of 8
(item 5, D791). Nothing more is proposed.

Answer: yes
