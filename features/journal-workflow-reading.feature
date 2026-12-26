Feature: Workflow reading — what a reader is handed about a dynamic workflow's run

  A dynamic workflow runs many subagents at once, and the main agent that
  launched it has moved on by the time its result arrives. Treecontext puts
  one line beside that result: the run, its counts by outcome, the
  subagents worth a look, and how to read the rest; the client's result is
  never touched, and a briefed leg returning late gets its pointer the same
  way. A session that starts after a /clear while runs are open is handed a
  packet section on them, each subagent "not yet ended" named; when the
  packet would overflow the briefs, then the names, then the runs least
  recently heard from give way, never the chapter or the bookmark. A read
  of a run explains its own counts at any size. An ordinary search names the
  lane that holds more of its words than any hit, and counts the lanes with
  no summary; a subagent's own search
  stays in its lane and launch. Exports leave the script's replies and
  prompts out unless asked; a harness reads a workflow's run as its own.

  Rulings D369, D479, D481, D491, D496, D498, D522, D539, D545, D551, D554, D556, D567, D573, D589, D590, D591, D630, D631, D646 of the beta.5 interview, 2026-11-15 to 2026-11-18; D1925 to D1929 of 2026-12-26.
  Every Then here reads a hook's emitted context, a tool's reply, an exported file or the store, never a live reply.

  @D496
  Scenario Outline: the line beside the result of a run of <subagents> subagents counts <summarized> with a summary and <nostop> without a stop
    Given the main agent launched the workflow run "r7" of <subagents> subagents and has since moved on to other work
    And <summarized> of them ended with a summary and <nostop> ended without a stop event
    And the workflow's result as the client sends it reads <result>
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result one line from treecontext that names the run "r7" and says <summarized> ended with a summary and <nostop> ended without a stop event
    And that line says how to read the run "r7" and how to read one subagent's lane
    And the main agent receives the result <result> byte for byte as the client sent it
    And the hook's output carries the line as added context and leaves the client's result text unchanged

    Examples:
      | subagents | summarized | nostop | result            |
      | 1         | 1          | 0      | ["one"]           |
      | 3         | 2          | 1      | ["s1","s2",""]    |

  @D496
  Scenario: a result arriving in the session after a /clear gets the same line
    Given the main agent launched the workflow run "r7" of 3 subagents, and the developer then typed /clear
    When the workflow's result arrives in the session that began after the /clear
    Then the new session's agent receives beside the result the same line naming the run "r7", its counts and how to read it

  @D497
  Scenario: a workflow's result does not arrive with nothing from treecontext beside it
    Given the main agent launched the workflow run "r7" of 3 subagents
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result exactly 1 line from treecontext, naming the run "r7"

  @D497
  Scenario: the session after a /clear is not left with no link to a run it never saw start
    Given the main agent launched the workflow run "r7" of 3 subagents, and the developer then typed /clear
    When the workflow's result arrives in the session that began after the /clear
    Then the new session's agent receives beside the result 1 line from treecontext naming the run "r7" and how to read it

  @D498
  Scenario: a run in which every subagent ended with a summary gets its name, its counts and the reading line alone
    Given the workflow run "r7" labeled "w3x2" of 3 subagents that all ended with a summary, none under a brief, and no workers
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result one line that names the run "r7" and its label "w3x2"
    And that line carries the run's counts and the line on how to read the run and one subagent's lane
    And that line names no subagent

  @D498
  Scenario: the line beside a relaunch's result says how many subagents were replayed and how many ran, and names the earlier attempt that never stopped
    Given the workflow run "r7" of 3 subagents relaunched, the client's events showing 2 of them replayed and 1 run anew as a new subagent
    And its 4 subagents: 3 ended with a summary, among them "agent-a01" and the 1 run anew, and 1 ended without a stop event, that 1 being the earlier attempt of the 1 run anew, its lane empty
    When the relaunch's result arrives in the conversation
    Then the main agent receives beside the result one line that counts 4 subagents, 3 ended with a summary, 0 stopped leaving no summary and 1 ended without a stop event
    And that line names the 1 that ended without a stop event with its label and its lane empty, and gives no reason for how it ended
    And that line counts 3 ended with a summary and names none of them, "agent-a01" among them
    And that line says 2 subagents were replayed and 1 ran

  @D498
  Scenario: the line beside a result names a subagent under a brief and one that ended without a stop event, and counts a worker apart
    Given the workflow run "r7" of 3 subagents: "agent-a01" labeled "s1", a reviewer working under a brief of the run "login-rework", which writes checkpoint number 1 under the key "login-form" there, starts 1 headless worker and ends with a summary
    And "agent-a02" labeled "s2", a default subagent that ends with a summary
    And "agent-a03" labeled "s3", of a type limited to 1 turn, which makes 1 tool call and ends without a stop event
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result one line that counts 3 subagents, 2 ended with a summary, 0 stopped leaving no summary and 1 ended without a stop event
    And that line counts 1 worker apart from the 3 subagents
    And that line names "agent-a03" with the label "s3" and 1 tool call in its lane
    And that line names "agent-a01" with the run "login-rework" and the checkpoint number 1 it wrote there
    And that line does not name "agent-a02"

  @D498
  Scenario: the line beside a result names a subagent that stopped leaving no summary, and says a worker is still going
    Given the workflow run "r7" of 2 subagents, 1 ended with a summary and "agent-a02" stopped leaving no summary
    And the workflow run "r8" of 1 subagent, "agent-a01", which started 1 headless worker that is still going when the workflow's result arrives
    When each workflow's result arrives in the conversation and the journal can be read
    Then the main agent receives beside the result of "r7" one line that counts 2 subagents, 1 ended with a summary and 1 stopped leaving no summary
    And the line beside the result of "r7" names "agent-a02" with its label and what its lane holds
    And the main agent receives beside the result of "r8" one line that counts 1 worker apart from the 1 subagent
    And the line beside the result of "r8" says a worker of "agent-a01" is still going

  @D498
  Scenario: the line says when the run was opened before this session's /clear
    Given the workflow run "r7" opened at 14:02, and the developer typed /clear at 14:30
    When the workflow's result arrives at 15:10 in the session that began after the /clear
    Then the new session's agent receives beside the result one line that gives 14:02 as the time the run "r7" was opened and says that this was before this session's /clear

  @D498
  Scenario: the line beside a result says when the journal was down or cannot be read
    Given the workflow run "r7" of 3 subagents, during which the journal could not save from 14:10 to 14:14, and nothing was lost
    And the workflow run "r8" of 3 subagents, whose result arrives while the journal cannot be read
    When each workflow's result arrives in the conversation
    Then the main agent receives beside the result of "r7" one line that says the journal was down, for 4 minutes, and that nothing was lost
    And the main agent receives beside the result of "r8" one line that says only that the journal is unavailable
    And the line beside the result of "r8" gives no counts

  @D369 @D1361 @D1363
  Scenario: a briefed leg's pointer to its summary row comes beside its return, whether the return comes within the turn or later
    Given a reviewer leg under the run "login-rework" and the key "review" that the Agent tool starts in the background and that returns within the turn
    And a builder leg under the run "login-rework" and the key "build" that the Agent tool starts in the background and that returns after the turn has ended
    When the reviewer leg finishes and its return reaches the main agent within the turn
    Then the main agent receives, beside the reviewer's return, one added line naming the summary row, its writer "reviewer", the run "login-rework" and the key "review"
    When the builder leg's return arrives later in the conversation, before the builder leg has stopped
    Then the main agent receives, beside the builder's return when it arrives, one added line saying its summary row, the words it handed back, is not written yet and is written at its stop, under its writer "builder", the run "login-rework" and the key "build"
    And the store holds no summary row of the builder's then
    When the builder leg stops
    Then the store holds its summary row, the words it handed back, under the writer "builder", the run "login-rework" and the key "build"

  @D491
  Scenario: the packet after a /clear carries a section on the runs still open after the chapter and the bookmark
    Given the main lane's chapter summary "plan: wire the login form; next: write its tests" and its newest bookmark "at: CSRF test failing in login.test"
    And the workflow run "r7" labeled "wclear" of 3 subagents still open: 1 ended, "agent-a01", and 2 not yet ended: "agent-a02" labeled "slow1" and "agent-a03" labeled "slow2"
    And the journal last heard from any of the subagents of "r7" at the moment of the last event it received from one of them, and the client's latest event gives the status word "running" for it
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent carries the chapter summary first, the bookmark next, and after them a section on the runs still open naming "r7"
    And the packet names "r7" with "wclear", 3 subagents, 1 ended, 2 not yet ended, and last heard from at the moment of the last event the journal received from one of them
    And the packet says "agent-a02" and "agent-a03" are "not yet ended"
    And the packet's section on the runs still open carries no "running"
    And the packet carries no status word for "r7"
    And the packet names "agent-a02" with "slow1" and "agent-a03" with "slow2" as pointers
    And the packet counts 1 ended and names none of them, "agent-a01" among them
    And the packet carries one line saying how to read a run and how to read one subagent's lane

  @D491
  Scenario: the list of subagents not yet ended has no number of its own
    Given the workflow run "r7" of 3 subagents still open, 2 of them not yet ended
    And the packet with both named stays under its limit
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent names both subagents not yet ended

  @D491
  Scenario: a read of an open run says what the packet says of it
    Given the workflow run "r7" still open after a /clear, the client listing it as running, its subagent "agent-a09" having sent no stop and the journal last hearing from it at its last tool call after the /clear
    When an agent reads the run "r7"
    Then the agent that reads the run sees "agent-a09" as "not yet ended", never "running", and the run last heard from at that call's moment

  @D539
  Scenario: the briefs give way first, to one line
    Given 5 briefs in effect, the oldest 9 days old, and the workflow run "r7" still open with 3 subagents not yet ended
    And the chapter summary, the bookmark, the runs with every subagent not yet ended named and the briefs in full would together pass the packet's limit
    And the packet fits once the briefs are one line
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent gives the briefs as one line: 5 in effect, the oldest 9 days old, and that the status lists them
    And the packet names every one of the 3 subagents not yet ended

  # Bound from stuck-runs-turns (2.1.332): seven workflows of one subagent
  # each, every one launched in its own turn, none with a stop or a result at
  # the second /clear; "r9" is the last launched. The lengths of the run lines
  # are the recorded runs' own (D693); the days are the test's clock.
  @D539 @D1370
  Scenario: with 6 runs stuck open for days the most recently heard from are named and the others counted in one line
    Given the main lane's chapter summary of 1300 characters opening "plan: wire the login form" and its newest bookmark of 1100 characters opening "at: CSRF test failing in login.test"
    And each open run's line with its counts 160 to 171 characters long
    And the workflow run "r9" still going, its subagents last heard from 1 minute ago
    And 6 other workflow runs open for days, their results never having arrived
    And 5 briefs in effect, and the runs' own lines with their counts would not all fit beside the chapter summary and the bookmark even with the briefs as one line and every subagent counted
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent names "r9" with its counts
    And the packet gives the open runs it does not name as one line saying how many more are open, when the oldest of them was last heard from, and that the status lists them
    And the runs the packet names and the runs that line counts make 7 open runs together
    And the packet carries the chapter summary's first line clipped at 280 characters and the bookmark's at 200, each with its length in full and the way to fetch it, and cut no further for the runs

  # Bound from four recordings and a store, the first events of each before
  # the /clear (D693): the run "r7" is terminal-clear-with-subagents-running
  # (2.1.330), the run "r5" workflow-stopped-by-tool (2.1.327), the run "r6"
  # workflow-1-subagent-1-call (2.1.328) received while the store could not
  # be written, and the finding comes from workflow-3-subagents-2-calls with
  # the run id of its launch's result taken out (D1301). A chapter summary of
  # 1300 characters and a bookmark of the longest first line the packet shows
  # whole, each referred to by a later note, put the packet over its limit.
  @D539
  Scenario: the lines that never give way stay while the briefs and the named subagents do
    Given the main lane's chapter summary of 1300 characters whose first line is 213 characters, opening "plan: wire the login form; next: write its tests", and its newest bookmark whose first line is 40 characters, opening "at: CSRF test failing in login.test", each referred to by a later note
    And a finding of the field check not yet said, the run "r5" stopped unfinished since the last session, the run "r6" whose record was completed late, and the brief "login-form" no longer handed out
    And 5 briefs in effect and the workflow run "r7" still open with 2 subagents not yet ended
    And the packet does not fit even with the briefs as one line
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent carries the chapter summary's first line with its length in full and the way to fetch it, and the bookmark's first line whole, never cut for the briefs or the run, followed by 4 lines: the finding of the field check, the run "r5" stopped unfinished, the run "r6" completed late, and the brief "login-form" no longer handed out
    And the packet gives the briefs in effect as one line: 5 in effect, the age of the oldest, and that the status lists them
    And the packet names the run "r7" with its counts, naming subagents not yet ended in turn until one more would bring the packet to 3000 characters and counting the others, the named and the counted together making 2, below those 4 lines

  @D522
  Scenario Outline: a read of a run of <subagents> subagents names the <nostop> without a stop, the <briefed> under a brief and the <workers> workers
    Given the workflow run "r7" of <subagents> subagents and <workers> workers: <summarized> ended with a summary and <nostop> ended without a stop event, <briefed> of the <subagents> having worked under a brief of the run "login-rework"
    When an agent reads the run "r7" in the conversation
    Then the agent that reads the run sees the run's facts and its counts for the whole run: <subagents> subagents, <summarized> ended with a summary, <nostop> ended without a stop event, <briefed> under a brief and <workers> workers
    And the agent sees each of the <nostop> that ended without a stop event named with its id, its label when known and what its lane holds
    And the agent sees each of the <briefed> that worked under a brief named with the run "login-rework"
    And the agent sees each of the <workers> workers under the subagent that started it

    Examples:
      | subagents | workers | summarized | nostop | briefed |
      | 1         | 0       | 1          | 0      | 0       |
      | 3         | 1       | 2          | 1      | 1       |

  @D522
  Scenario: a read of a small run lists the subagents that ended with a summary by pointer, never by text
    Given the workflow run "r7" of 3 subagents: "agent-a01" ended with the summary "login checked", "agent-a02" ended with a summary and "agent-a03" ended without a stop event
    When an agent reads the run "r7" in the conversation
    Then the agent that reads the run sees "agent-a01" and "agent-a02" listed as ended with a summary
    And the agent sees a pointer to the summary of "agent-a01" and not the text "login checked"

  @D573
  Scenario: a read of a run of 1 launched subagent counts the 1 the journal saw start, and says so
    Given the developer launched a workflow of 1 subagent, and the client's recorded events carried 1 subagent start event for the run "r7"
    When an agent reads the run "r7"
    Then the agent that reads the run sees 1 subagent, and the read says the count is of the subagents the journal saw start
    And the agent sees no number of subagents the workflow's script meant to start

  @D573
  Scenario: a read of a run says what the journal saw of each subagent
    Given the workflow run "r7" whose subagent "agent-a22" sent its start and no stop, left no summary, and whose lane holds a capture gap
    And whose subagent "agent-a01" sent its start and its stop and left a summary
    When an agent reads the run "r7"
    Then the agent that reads the run sees for "agent-a22" that its start arrived, its stop did not, it left no summary, and its lane has a gap
    And the agent sees for "agent-a01" that its start and its stop arrived and it left a summary

  @D545
  Scenario: a default subagent in a workflow of 3 searches its own lane and its launch
    Given the workflow run "r7" of 3 default subagents, among them "agent-a05", launched under the main agent's plan "Plan: trace the CSRF token mismatch in the login form and report it"
    And its own lane, the launch of "r7" and its script each hold a row mentioning "CSRF token mismatch", and every other subagent of "r7" holds a row mentioning "CSRF token mismatch"
    And a store holding the lanes of default subagents of earlier, unrelated workflows, each mentioning "CSRF token mismatch"
    When "agent-a05" searches "CSRF token mismatch" without asking for more
    Then the reply "agent-a05" receives draws on its own lane, the launch of "r7", the script captured with the launch and the plan "Plan: trace the CSRF token mismatch in the login form and report it"
    And the reply carries no row of any other subagent of "r7" or of any other workflow
    And the reply "agent-a05" receives says its own lane and the launch of "r7" were searched

  @D545
  Scenario: a default subagent asking by name reaches its run's other subagents or the whole store
    Given the workflow run "r7" of 3 default subagents, among them "agent-a05" and "agent-a06", whose lane mentions "echo"
    And an earlier workflow run "r3" whose default subagent's lane mentions "echo"
    When "agent-a05" searches "echo" asking for its run "r7" by name
    Then the reply "agent-a05" receives carries the row of "agent-a06" that mentions "echo"
    When "agent-a05" searches "echo" asking for the whole store by name
    Then the reply "agent-a05" receives carries the row of the run "r3" that mentions "echo"

  @D545
  Scenario: a workflow subagent of a named agent type searches its role's earlier trail and the plan as today
    Given the workflow run "r7" whose subagent "agent-a08" is of the agent type "reviewer"
    And an earlier reviewer subagent whose trail mentions "reviewer 1 checked the login form: ok", and the main agent's plan "Plan: trace the CSRF token mismatch in the login form and report it"
    When "agent-a08" searches "reviewer 1 checked the login form" without asking for more
    Then the reply "agent-a08" receives carries the earlier reviewer's trail and the plan

  @D546
  Scenario: a default subagent's search does not return every default subagent of every workflow
    Given the workflow run "r7" of 3 default subagents, among them "agent-a05", whose own lane holds the one row that mentions "amber gasket mismatch", its launch, script and plan mentioning no "amber gasket mismatch"
    And 1 earlier workflow run whose 2 default subagents' lanes mention "amber gasket mismatch"
    When "agent-a05" searches "amber gasket mismatch", the words it read from "phrase.txt", without asking for more
    Then the reply "agent-a05" receives holds 1 hit, its own row that mentions "amber gasket mismatch"

  @D551
  Scenario: a match only in a trail of a run of 3 leaves breadcrumbs naming the 1 lane that holds it
    Given the finished workflow run "r7" of 3 subagents in which 1 subagent lane holds a tool call whose output mentions "second2"
    And no summary and no row of the main agent's mentions it
    When the main agent searches "second2" without asking for the whole store
    Then the main agent's search reply returns no hit of its own
    And the main agent's search reply leaves breadcrumbs naming the run "r7" and the 1 lane that holds a match, by its id and its label when known

  @D551
  Scenario: the main agent's search returns its own rows and the summaries and points into the trail for the rest
    Given the finished workflow run "r7" of 3 subagents
    And the main agent's note "done1 seen in staging" and the subagent "agent-a01"'s summary "done1"
    And the subagent "agent-a17" labeled "a2", whose tool call's output holds the only match for "second2" in a subagent's trail
    When the main agent searches "done1 second2" without asking for the whole store
    Then the main agent's search reply returns the note and the summary as hits
    And the main agent's search reply returns no tool call of "agent-a17" as a hit
    And the main agent's search reply names "agent-a17" with "a2", the way to search that one lane and the way to read the run "r7"

  @D551
  Scenario: a search with no match anywhere says so
    Given a store in which no row holds "CSRF token mismatch"
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply says no match lies anywhere in the store

  @D552 @D1925
  Scenario: a match held only in a subagent's trail does not come back as a bare empty result
    Given the finished workflow run "r7" whose subagent "agent-a17" holds the only match for "visible", in a tool call's output
    When the main agent searches "visible" without asking for the whole store
    Then the main agent's search reply names the lane "agent-a17" of the run "r7", and says that its best entry holds 1 of the 1 word searched for

  # The words of the four scenarios below are a recording's (r-search-3,
  # 2.1.332): its developer never typed "amber gasket mismatch", which its
  # subagents read from a file, so the main lane holds none of the three words
  # until the main agent's notes do.
  @D1925 @D1926
  Scenario: a helper's entry that holds more of the words than any hit is named first, though the page is full
    Given a finished workflow run of 2 subagents, each of which read "amber gasket mismatch" from a file and echoed it, no row of the main agent's holding any of the three words
    And the main agent's notes "the gasket drawing is filed" and "a mismatch in the totals"
    When the main agent searches "amber gasket mismatch" for a page of two
    Then the main agent's search reply returns those two notes as its hits
    And the search reply names the 2 subagents' lanes, each with its run, the way to search that one lane and the way to read the run, and says that its best entry holds 3 of the 3 words searched for
    And the search reply says nothing more of "amber", which no hit holds and those lanes do
    And the search reply counts no matches, in no trail and in no run

  @D1925
  Scenario: trails that only repeat words the page already answers are not named
    Given a finished workflow run of 2 subagents, each of which read "amber gasket mismatch" from a file and echoed it, no row of the main agent's holding any of the three words
    And the main agent's notes "amber gasket mismatch: the supplier sent the old part" and "a mismatch in the totals"
    When the main agent searches "amber gasket mismatch" for a page of two
    Then the main agent's search reply returns those two notes as its hits
    And the search reply names no lane and no word, and ends with the line counting the lanes with no summary

  @D1925 @D1927
  Scenario: a rare word that no hit holds is answered with the best entry that holds it, and where it lies
    Given a finished workflow run of 2 subagents, each of which read "amber gasket mismatch" from a file and echoed it, no row of the main agent's holding any of the three words
    And the main agent's notes "the login form is wired", "the login form is reviewed" and "the cookie store is rewritten"
    When the main agent searches "login form cookie" for a page of two
    Then the main agent's search reply returns the first two of those notes as its hits
    And the search reply says that no hit holds "cookie", and names the note "the cookie store is rewritten" by its id, in the search's own lane
    And the search reply names no lane

  @D1925 @D1926
  Scenario: the orientation search names nowhere else to look
    Given a finished workflow run of 2 subagents, one of which holds the words of the orientation search in a tool call's output
    And the main agent's note "the next release waits", its lane holding no row with more of those words than that tool call
    When the main agent makes the orientation search the instructions name, for a page of two
    Then the search reply names no lane and no word, and ends with the line counting the lanes with no summary

  @D556 @D631
  Scenario Outline: every ordinary search reply ends with a count of <nosummary> lanes with no summary, <notended> not yet ended
    Given a session whose chain holds <nosummary> subagent lanes that have no summary, <notended> of them not yet ended, among lanes that have one
    And the main agent's own note "login form wired" is the only row in the store that mentions "login"
    When the main agent makes an ordinary search for "login"
    Then the main agent's search reply ends with one line saying <saying>
    And the main agent's search reply names none of the <nosummary> lanes
    And the main agent's search reply returns the note "login form wired" as its 1 hit

    Examples:
      | nosummary | notended | saying                                                                                                                                          |
      | 0         | 0        | that no subagent lane of this session's chain lacks a summary, and nothing on how to list any                                                   |
      | 3         | 3        | 3 subagent lanes of this session's chain have no summary, 3 of them not yet ended, and how to list them, the list reaching the whole store     |

  # Bound from five recordings in one store (D693): the run "r1" is
  # workflow-subagent-endings (2.1.327), "r2" workflow-turn-limits-3-and-6
  # (2.1.328), "r3" workflow-structured-reply-fails-validation (2.1.327), "r7"
  # workflow-stall-restarts (2.1.327) and "r5"
  # session-killed-with-workflow-running (2.1.328); each is received on the
  # clock of its own time of day, so that a time narrows; the lines of "r3"
  # arrive a minute apart, so that its lane's start and its end read
  # different minutes. Literals reworded (D693), old beside new: "agent-a33"
  # -> "val-fail"; "reviewer" -> "workflow-subagent"; run "r7" -> "r3"; end
  # 14:20 -> 14:18 (the first rewording read 14:10 and could not tell an end
  # from a start); 48 rows -> 1 row (the count is read from the store's own
  # rows by SQL, for every lane); 349 lanes -> 16; the window 14:00 to 14:30
  # -> 14:05 to 14:15.
  @D556
  Scenario: the list of lanes with no summary is a request of its own, narrowed by time, type, label, run and outcome
    Given a store holding 16 subagent lanes that have no summary
    And among them "val-fail" of the type "workflow-subagent" in the run "r3", started at 14:10 and ended at 14:18 holding 1 row, stopped leaving no summary
    And a lane of the type "workflow-subagent" started at 14:00 and a lane of the type "limited3" started at 14:05, both with no summary
    And 3 of them in the run "r5" not yet ended and 8 in "r7" ended without a stop event
    And 2 of them labeled "try-1-395"
    When the main agent asks for the list of lanes that have no summary, narrowed to 14:05 to 14:15 and the agent type "workflow-subagent"
    Then the main agent receives "val-fail" with its type "workflow-subagent", its run "r3", its start 14:10 and end 14:18, 1 row and the outcome "stopped leaving no summary"
    And the main agent receives no lane that started outside 14:05 to 14:15 or of another type
    And the list the main agent receives holds "val-fail" and neither the "workflow-subagent" lane started at 14:00 nor the "limited3" lane started at 14:05
    When the main agent asks for the list of lanes that have no summary, narrowed to the run "r7" and the outcome "ended without a stop event"
    Then the main agent receives the 8 lanes of "r7" that ended without a stop event and no other
    When the main agent asks for the list of lanes that have no summary, narrowed to the outcome "not yet ended"
    Then the main agent receives the 3 lanes of "r5" and no other
    When the main agent asks for the list of lanes that have no summary, narrowed to the label "try-1-395"
    Then the main agent receives the 2 lanes labeled "try-1-395" and no other

  @D554
  Scenario: a search that misses everywhere carries the count line alone, and more words find the record
    Given the record says "CSRF token mismatch" and the developer asks about "the login bug"
    And a session whose chain holds 3 subagent lanes that have no summary, all 3 not yet ended
    When the main agent searches "login bug" and the search finds no match anywhere in the store
    Then the main agent's search reply says plainly that nothing matched anywhere
    And the main agent's search reply ends with the line counting 3 subagent lanes of this session's chain with no summary and 3 not yet ended
    And the main agent's search reply carries no list of runs or lanes to walk and no other words to search
    When the main agent searches "login bug CSRF token"
    Then the main agent's search reply returns the row that says "CSRF token mismatch"

  @D590 @D1929
  Scenario: the breadcrumbs and the count line go to a session's own agent and to no subagent
    Given a session in the worktree "wt1" that launched the workflow run "r7", still going, whose subagent "agent-a17" echoed "CSRF token mismatch" in a tool call's output and stopped, the only subagent lane that holds a match for it, and the only entry of the store that holds "stdout" beside it
    And 2 subagent lanes of the worktree session's chain that have no summary and are not yet ended: the subagent "agent-a05" of the run "r7" and a third subagent of it
    And a tester subagent the Agent tool started
    When the worktree session's own agent searches "CSRF token mismatch stdout" without asking for the whole store
    Then the worktree session's agent's search reply names "agent-a17" as a breadcrumb
    And that reply ends with the line counting 2 subagent lanes of the worktree session's chain with no summary
    When the tester searches "CSRF token mismatch stdout" without asking for more
    Then the reply the tester receives names no lane as a breadcrumb and carries no line counting lanes with no summary
    When "agent-a05" reads the file "phrase.txt" and then searches "CSRF token mismatch stdout" without asking for more
    Then the reply "agent-a05" receives names no lane as a breadcrumb and carries no line counting lanes with no summary

  @D646
  Scenario: a search whose caller cannot be told is answered as the session's own agent's
    Given a session whose own agent and the workflow run "r7" of 3 default subagents, among them "agent-a05", are live at once
    And the main agent's note "Plan: trace the CSRF token mismatch in the login form and report it", the subagent "agent-a01"'s summary "CSRF token mismatch seen.", and the subagent "agent-a17"'s tool call whose output mentions "CSRF token mismatch" and whose description alone of these says "string"
    And 2 subagent lanes of that session's chain that have no summary
    When a search for "CSRF token mismatch string" comes from an agent of that session the journal cannot tell
    Then the search reply returns the note and the summary as hits, and no tool call of "agent-a17"
    And the search reply names "agent-a17" as a breadcrumb and ends with the line counting 2 subagent lanes of that session's chain with no summary
    And the search reply says the caller could not be told, and that this is why it was answered so
    When "agent-a05" searches "CSRF token mismatch string" and the journal can tell it is that default subagent
    Then the reply "agent-a05" receives says its own lane and the launch of "r7" were searched, names no lane as a breadcrumb and carries no line counting lanes with no summary

  @D567
  Scenario Outline: a default handoff from <runs> workflow runs of <subagents> subagents keeps the <briefed> briefed summaries and leaves <left> out
    Given developer A's store holding the chapter summary "plan: wire the login form; next: write its tests" and the summary "gamma" of a general-purpose subagent the Agent tool started
    And <runs> workflow runs with <subagents> subagents between them, each with a summary, <briefed> of which worked under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds the chapter summary, the general-purpose subagent's summary and the <briefed> briefed subagents' summaries
    And the file A commits holds <runs> run lines, each with the run's id, its label when known, when it ran and its counts
    And the tool's reply says <left> workflow subagents' summaries were left out and how to export a run
    And the tool's reply carries no warning

    Examples:
      | runs | subagents | briefed | left |
      | 1    | 1         | 0       | 1    |
      | 1    | 2         | 2       | 0    |

  @D567
  Scenario: a default handoff holds no unbriefed workflow subagent's summary, structured reply or final message alike
    Given developer A's store holding the workflow run "r7" whose subagent "agent-a01" ended with a structured reply naming "x" and "agent-a02" with the final message "zebra-quartz-71", neither under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds neither the reply of "agent-a01" nor the final message of "agent-a02"

  @D568
  Scenario: a default handoff does not commit every workflow subagent's structured reply unwarned
    Given developer A's store holding the workflow run "r7" of 8 subagents, 6 of them ending with a summary, 2 of those a structured reply, none under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds neither of the 2 structured replies, and the tool's reply says 6 were left out

  @D589
  Scenario: a workflow run's default export of 8 subagents says how many summaries it holds
    Given the workflow run "r7" of 8 subagents, 6 with a summary, 2 of those structured replies
    When an agent exports the run "r7" in its default form through the tools
    Then the file written holds each of the 6 subagents' summaries, as any run's default export does
    And the tool's reply says the file holds 6 subagents' summaries, written by the subagents and not for a reader, and that they can quote whatever those subagents saw
    And the file is written on that one call and the tool's reply asks no acknowledgement

  @D591
  Scenario: a workflow subagent's prompt travels only in a whole export
    Given a store holding the workflow run "r7" whose subagent "agent-a01" was given the prompt "Reply with only this word: zebra-quartz-71"
    When the developer exports the whole journal
    Then the tool's reply carries the warning that captured tool output can hold secrets, tokens and keys, and the file is written only after it
    And the file written holds the prompt "Reply with only this word: zebra-quartz-71"
    When developer A exports a handoff without choosing a form
    Then the file A commits does not hold the prompt "Reply with only this word: zebra-quartz-71"
    When the developer exports the run "r7" in its default form
    Then the file written does not hold the prompt "Reply with only this word: zebra-quartz-71"

  @D479
  Scenario: a harness reads a workflow's run by the means it reads its own
    Given the harness's run "r1" whose key "login-form" holds checkpoint number 4
    And the workflow run "r7" in the same store, of 3 subagents, each with a summary and the lanes holding 1, 3 and 1 tool calls, its subagent "agent-a07" having worked under a brief naming the run "login-rework" and the key "login-form", and written checkpoint number 1 there
    When a harness with no model asks for the checkpoint in effect under the key "login-form" on the run "login-rework"
    Then the harness receives checkpoint number 1 with the writer "agent-a07" and the run's facts beside it
    And the harness sees the workflow launch "r7" named beside the leg of "agent-a07"
    When a harness with no model asks for the checkpoint in effect under the key "login-form" on the run "r1"
    Then the harness receives checkpoint number 4 of "r1" and nothing of "r7"
    When a harness exports the run "r7" without naming a form
    Then the file the harness receives is the run's skeleton holding the 3 subagents' summaries, its head naming the form
    When a reader runs plain SQL against the store file for the run "r7"
    Then the reader sees each row of "r7" naming its writer, its moment and its subagent's lane, and every lane naming the run "r7"

  @D481
  Scenario: the session after a /clear reads what each subagent of a running workflow was doing, each apart
    Given the workflow run "r7" of 3 subagents still open, "agent-a01" ended with its summary and "agent-a02" and "agent-a03" not yet ended, the lane of "agent-a01" holding its tool call and the other two lanes none yet
    And the client sent for it, before the developer typed /clear, 3 starts, 1 stop and 1 tool call
    When the developer asks the session after the /clear to reorient and its agent reads the run "r7"
    Then the agent that reads the run sees each of "agent-a01", "agent-a02" and "agent-a03" with its own lane, every row in it written by that subagent
    And the agent sees the main agent's rows from before the /clear in the main lane, apart from the subagents'
    When the session after the /clear reads the store
    Then a reader of the store by plain SQL finds the 3 starts, the 1 stop and the 1 tool call, each naming its writer

  @D482
  Scenario: no subagent's row reads as another's after a /clear
    Given the workflow run "r7" of 3 subagents still open, "agent-a01", "agent-a02" and "agent-a03" having made 1 tool call each, the last two returning after the developer typed /clear
    When the developer asks the session after the /clear to reorient and its agent reads the run "r7"
    Then the agent that reads the run sees 1 tool call under each of "agent-a01", "agent-a02" and "agent-a03", each naming its own subagent as writer

  @D556 @D1780
  Scenario: lanes from before beta.5 whose end was never recorded are said to be so, not "not yet ended"
    Given a store holding 6 subagent lanes registered before 0.1.0-beta.5 that never sent a stop, and 2 lanes of today still running
    When the main agent makes an ordinary search
    Then the search reply's last line counts 2 lanes not yet ended and 6 with no end recorded, from before 0.1.0-beta.5

  @D556 @D1780
  Scenario: a session from before beta.5, resumed now, has its new subagents read as running
    Given a session registered before 0.1.0-beta.5 and resumed with this release, with a subagent at work
    When the main agent lists the lanes with no summary that are not yet ended
    Then that subagent's lane is listed

  @D584 @D1780 @D1849
  Scenario: the status counts an open run's lanes from before beta.5 apart
    Given a workflow's run still open with 3 subagents at work, and 1 more lane of it registered before 0.1.0-beta.5 that never recorded an end
    When the main agent calls status
    Then the run's entry counts 4 subagents, 0 ended, 3 not yet ended and 1 with no end recorded, from before 0.1.0-beta.5

  # ---- a subagent's lane gives its report once (D1835, the owner's ruling of 2026-12-02)

  @D148 @D1835
  Scenario: reading a subagent's lane gives its report once, and the hand-back call as a preview
    Given a subagent that handed back a report of 16000 characters and stopped
    When the main agent reads that subagent's lane, newest first, two entries
    Then it gets the report whole once, as the lane's summary, and the hand-back call as a preview that says the report's full length and how to fetch it
    And a test run in the same lane is returned whole

  @D1835 @D1836
  Scenario: a hand-back call is returned whole while the lane's summary holds other words
    Given a subagent that stopped with its closing words, was sent back and handed back a report of 16000 characters, and has not stopped again
    When the main agent reads that subagent's lane
    Then it gets the hand-back call whole, with the report of 16000 characters in it
    And it gets the lane's summary whole, the subagent's closing words

  @D1835 @D1836
  Scenario: a hand-back replayed from a recording, long enough for its call to keep a whole copy, is read once
    Given a workflow's subagent whose hand-back of 531 characters and whose stop are replayed from a recording of Claude Code
    When the main agent reads that subagent's lane
    Then it gets the 531 characters whole once, as the lane's summary, and the hand-back call as a preview that names that summary
    And the hand-back call fetched by its id is returned whole, the 531 characters in it
