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
  of a run explains its own counts at any size. An ordinary search leaves
  breadcrumbs and a count of lanes with no summary; a subagent's own search
  stays in its lane and launch. Exports leave the script's replies and
  prompts out unless asked; a harness reads a workflow's run as its own.

  Rulings D369, D479, D481, D491, D496, D498, D522, D539, D545, D551, D554, D556, D567, D573, D589, D590, D591, D630, D631, D646 of the beta.5 interview, 2026-11-15 to 2026-11-18.
  Every Then here reads a hook's emitted context, a tool's reply, an exported file or the store, never a live reply.

  @D496
  Scenario Outline: the line beside the result of a run of <subagents> subagents counts <summarized> with a summary and <nostop> without a stop
    Given the main agent launched the workflow run "r7" of <subagents> subagents and has since moved on to other work
    And <summarized> of them ended with a summary and <nostop> ended without a stop event
    And the workflow's result as the client sends it reads "3 findings: CSRF token mismatch in login.ts"
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result one line from treecontext that names the run "r7" and says <summarized> ended with a summary and <nostop> ended without a stop event
    And that line says how to read the run "r7" and how to read one subagent's lane
    And the main agent receives the result "3 findings: CSRF token mismatch in login.ts" byte for byte as the client sent it
    And the hook's output carries the line as added context and leaves the client's result text unchanged

    Examples:
      | subagents | summarized | nostop |
      | 1         | 1          | 0      |
      | 3         | 2          | 1      |
      | 64        | 61         | 3      |
      | 1000      | 994        | 6      |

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
    Given the workflow run "r7" labeled "audit the login flow" and the workflow run "r8" with no label known, each of 64 subagents that all ended with a summary, none under a brief, and no workers
    When each workflow's result arrives in the conversation
    Then the main agent receives beside the result of "r7" one line that names the run "r7" and its label "audit the login flow"
    And the main agent receives beside the result of "r8" one line that names the run "r8" and reads "label unknown" for its label
    And each line carries the run's counts and the line on how to read the run and one subagent's lane
    And each line names no subagent

  @D498
  Scenario: the line beside a run's result names the subagents worth a look and counts the rest
    Given the workflow run "r7" relaunched, the client's events showing 60 of its first 64 subagents replayed and 4 run anew as new subagents
    And its 68 subagents: 62 ended with a summary, among them "agent-a01" and the 4 run anew, 2 stopped leaving no summary and 4 ended without a stop event, those 4 being the earlier attempts of the 4 run anew
    And the subagent "agent-a03" labeled "reviewer" stopped leaving no summary, its lane holding 12 tool calls
    And the subagent "agent-a41" with no label known ended without a stop event, its lane empty, the client stating no reason
    And the subagent "agent-a07" ended without a stop event after working under a brief of the run "r2", writing checkpoints number 3 and 4 under the key "login-form" there
    And 2 headless workers started by its subagents, the one "agent-a12" started still going
    When the relaunch's result arrives in the conversation
    Then the main agent receives beside the result one line that counts 68 subagents, 62 ended with a summary, 2 stopped leaving no summary and 4 ended without a stop event
    And that line counts 2 workers apart from the 68 subagents
    And that line names "agent-a03" with the label "reviewer" and 12 tool calls in its lane
    And that line names "agent-a41" with its lane empty
    And that line names "agent-a41" and gives no reason for how it ended
    And that line counts 62 ended with a summary and names none of them, "agent-a01" among them
    And that line names "agent-a07" with the run "r2" and the checkpoints number 3 and 4 it wrote there
    And that line says a worker of "agent-a12" is still going
    And that line says 60 subagents were replayed and 4 ran

  @D498
  Scenario: the line says when the run was opened before this session's /clear
    Given the workflow run "r7" opened at 14:02, and the developer typed /clear at 14:30
    When the workflow's result arrives at 15:10 in the session that began after the /clear
    Then the new session's agent receives beside the result one line that gives 14:02 as the time the run "r7" was opened and says that this was before this session's /clear

  @D498
  Scenario: the line beside a result says when the journal was down or cannot be read
    Given the workflow run "r7" of 64 subagents, during which the journal could not save from 14:10 to 14:14, and nothing was lost
    And the workflow run "r8" of 64 subagents, whose result arrives while the journal cannot be read
    When each workflow's result arrives in the conversation
    Then the main agent receives beside the result of "r7" one line that says the journal was down, for 4 minutes, and that nothing was lost
    And the main agent receives beside the result of "r8" one line that says only that the journal is unavailable
    And the line beside the result of "r8" gives no counts

  @D498 @D630
  Scenario Outline: the line beside the result stays under 3000 characters where naming every subagent would take <full>
    Given the workflow run "r7" of 1000 subagents whose <unsummarized> subagents that did not end with a summary, each named with its id, its label and what its lane holds, would make the line <full> characters long
    When the workflow's result arrives in the conversation
    Then the main agent receives beside the result one line of under 3000 characters
    And that line names <naming>

    Examples:
      | full  | unsummarized | naming                                                                                   |
      | 400   | 5            | every one of the 5 and counts none of them                                               |
      | 2999  | 40           | every one of the 40 and counts none of them                                              |
      | 3000  | 41           | subagents in turn until one more would bring the line to 3000 characters, and counts the others, the named and the counted together making 41 |
      | 3001  | 41           | subagents in turn until one more would bring the line to 3000 characters, and counts the others, the named and the counted together making 41 |
      | 40000 | 600          | subagents in turn until one more would bring the line to 3000 characters, and counts the others, the named and the counted together making 600 |

  @D369
  Scenario: a briefed leg's pointer to its summary row comes beside its return, whether the return is direct or late
    Given a reviewer leg under the run "r1" and the key "login-form" that the Agent tool returns directly
    And a builder leg under the run "r1" and the key "login-form" that the Agent tool launched in the background
    When the reviewer leg finishes and the Agent tool returns it
    Then the main agent receives, beside the Agent tool's result, one added line naming the summary row, its writer "reviewer", the run "r1" and the key "login-form"
    When the builder leg's return arrives later in the conversation as a notification
    Then the main agent receives, beside the builder's return when it arrives, the same one added line, naming the summary row, its writer "builder", the run "r1" and the key "login-form"

  @D491
  Scenario: the packet after a /clear carries a section on the runs still open after the chapter and the bookmark
    Given the main lane's chapter summary "plan: wire the login form; next: write its tests" and its newest bookmark "at: CSRF test failing in login.test"
    And the workflow run "r7" labeled "audit the login flow" of 64 subagents still open, paused by the developer 3 hours ago: 61 ended, among them "agent-a01", 2 of the ended ones having given no stop, and 3 not yet ended: "agent-a09" labeled "reviewer", "agent-a10" and "agent-a11" with no label known
    And the journal last heard from any of the subagents of "r7" at 15:42, and the client's latest event gives the status word "paused" for it
    And the workflow run "r8" with no label known, still open, waiting for a usage limit to reset, for which the client gives no status word
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent carries the chapter summary first, the bookmark next, and after them a section on the runs still open naming "r7"
    And the packet names "r7" with "audit the login flow", 64 subagents, 61 ended, 3 not yet ended, 2 that gave no stop, and last heard from at 15:42
    And the packet names "r8" with "label unknown"
    And the packet says "agent-a09" is "not yet ended"
    And the packet's section on the runs still open carries no "running"
    And the packet carries "paused" for "r7", marked as the client's word
    And the packet carries neither "paused" nor "waiting" for "r8"
    And the packet names "agent-a09" with "reviewer", "agent-a10" and "agent-a11" as pointers
    And the packet counts 61 ended and names none of them, "agent-a01" among them
    And the packet carries one line saying how to read a run and how to read one subagent's lane

  @D491
  Scenario: the list of subagents not yet ended has no number of its own
    Given the workflow run "r7" of 64 subagents still open, 20 of them not yet ended
    And the packet with all 20 named stays under its limit
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent names all 20 subagents not yet ended

  @D491
  Scenario: subagents not yet ended past the packet's limit are counted, the chapter and the bookmark kept whole
    Given the main lane's chapter summary "plan: wire the login form; next: write its tests" and its newest bookmark "at: CSRF test failing in login.test"
    And the workflow run "r7" of 1000 subagents still open, 400 of them not yet ended, too many to name within the packet's limit
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent names subagents not yet ended in turn until one more would bring the packet to 3000 characters, and counts the others, the named and the counted together making 400
    And the whole packet is under 3000 characters
    And the packet carries the chapter summary and the bookmark whole

  @D491
  Scenario: a read of an open run says what the packet says of it
    Given the workflow run "r7" still open, paused by the developer, its subagent "agent-a09" having sent no stop and the journal last heard from it at 15:42
    When an agent reads the run "r7"
    Then the agent that reads the run sees "agent-a09" as "not yet ended", never "running", and the run last heard from at 15:42

  @D539
  Scenario: the briefs give way first, to one line
    Given 5 briefs in effect, the oldest 9 days old, and the workflow run "r7" still open with 30 subagents not yet ended
    And the chapter summary, the bookmark, the runs with every subagent not yet ended named and the briefs in full would together pass the packet's limit
    And the packet fits once the briefs are one line
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent gives the briefs as one line: 5 in effect, the oldest 9 days old, and that the status lists them
    And the packet names every one of the 30 subagents not yet ended

  @D539
  Scenario: when the briefs' one line is not enough, the named subagents give way to counts
    Given 5 briefs in effect and the workflow run "r7" still open with 400 subagents not yet ended
    And the packet does not fit even with the briefs as one line
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent gives the briefs as one line
    And the packet names the run "r7" with its counts, naming subagents not yet ended in turn until one more would bring the packet to 3000 characters and counting the others, the named and the counted together making 400

  @D539
  Scenario Outline: with <stuck> runs stuck open for days the most recently heard from are named and the others counted in one line
    Given the main lane's chapter summary of 1300 characters opening "plan: wire the login form" and its newest bookmark of 1100 characters opening "at: CSRF test failing in login.test"
    And each open run's line with its counts 250 characters long
    And the workflow run "r9" still going, its subagents last heard from 1 minute ago
    And <stuck> other workflow runs open for days, their results never having arrived
    And 5 briefs in effect, and the runs' own lines with their counts would not all fit beside the chapter summary and the bookmark even with the briefs as one line and every subagent counted
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent names "r9" with its counts
    And the packet gives the open runs it does not name as one line saying how many more are open, when the oldest of them was last heard from, and that the status lists them
    And the runs the packet names and the runs that line counts make <open> open runs together
    And the packet carries the chapter summary and the bookmark whole

    Examples:
      | stuck | open |
      | 1     | 2    |
      | 6     | 7    |
      | 200   | 201  |

  @D539
  Scenario: the lines that never give way stay while the briefs and the named subagents do
    Given the main lane's chapter summary "plan: wire the login form; next: write its tests" and its newest bookmark "at: CSRF test failing in login.test"
    And a finding of the field check not yet said, the run "r5" stopped unfinished since the last session, the run "r6" whose record was completed late, and the brief "login-form" no longer handed out
    And 5 briefs in effect and the workflow run "r7" still open with 400 subagents not yet ended
    And the packet does not fit even with the briefs as one line
    When the developer types /clear and sends the next prompt
    Then the packet handed to the new session's agent carries the chapter summary and the bookmark whole, followed by 4 lines: the finding of the field check, the run "r5" stopped unfinished, the run "r6" completed late, and the brief "login-form" no longer handed out
    And the packet gives the briefs in effect as one line: 5 in effect, the age of the oldest, and that the status lists them
    And the packet names the run "r7" with its counts, naming subagents not yet ended in turn until one more would bring the packet to 3000 characters and counting the others, the named and the counted together making 400, below those 4 lines

  @D522
  Scenario Outline: a read of a run of <subagents> subagents names the <nostop> without a stop, the <briefed> under a brief and the <workers> workers
    Given the workflow run "r7" of <subagents> subagents and <workers> workers: <summarized> ended with a summary and <nostop> ended without a stop event, <briefed> of the <subagents> having worked under a brief of the run "r2"
    When an agent reads the run "r7" in the conversation
    Then the agent that reads the run sees the run's facts and its counts for the whole run: <subagents> subagents, <summarized> ended with a summary, <nostop> ended without a stop event, <briefed> under a brief and <workers> workers
    And the agent sees each of the <nostop> that ended without a stop event named with its id, its label when known and what its lane holds
    And the agent sees each of the <briefed> that worked under a brief named with the run "r2"
    And the agent sees each of the <workers> workers under the subagent that started it

    Examples:
      | subagents | workers | summarized | nostop | briefed |
      | 1         | 0       | 1          | 0      | 0       |
      | 3         | 1       | 2          | 1      | 1       |
      | 1000      | 4       | 994        | 6      | 3       |

  @D522
  Scenario: a read of a small run lists the subagents that ended with a summary by pointer, never by text
    Given the workflow run "r7" of 3 subagents: "agent-a01" ended with the summary "login.ts sets no CSRF header", "agent-a02" ended with a summary and "agent-a03" ended without a stop event
    When an agent reads the run "r7" in the conversation
    Then the agent that reads the run sees "agent-a01" and "agent-a02" listed as ended with a summary
    And the agent sees a pointer to the summary of "agent-a01" and not the text "login.ts sets no CSRF header"

  @D522
  Scenario: a read of a run too large to list counts the subagents that ended with a summary and says how to read them
    Given the workflow run "r7" of 1000 subagents, 991 of them ended with a summary, too many to list within the size a reply is limited to
    When an agent reads the run "r7" in the conversation
    Then the agent that reads the run sees the 991 counted and not listed
    And the agent sees the way to read them 50 at a time and the way to read one by its id

  @D573
  Scenario Outline: a read of a run of <launched> launched subagents counts the <seen> the journal saw start, and says so
    Given the developer launched a workflow of <launched> subagents, and the client's recorded events carried <seen> subagent start events for the run "r7"
    When an agent reads the run "r7"
    Then the agent that reads the run sees <seen> subagents, and the read says the count is of the subagents the journal saw start
    And the agent sees no number of subagents the workflow's script meant to start

    Examples:
      | launched | seen |
      | 1        | 1    |
      | 64       | 61   |
      | 1000     | 997  |

  @D573
  Scenario: a read of a run says what the journal saw of each subagent
    Given the workflow run "r7" whose subagent "agent-a22" sent its start and no stop, left no summary, and whose lane holds a capture gap
    And whose subagent "agent-a01" sent its start and its stop and left a summary
    When an agent reads the run "r7"
    Then the agent that reads the run sees for "agent-a22" that its start arrived, its stop did not, it left no summary, and its lane has a gap
    And the agent sees for "agent-a01" that its start and its stop arrived and it left a summary

  @D545
  Scenario Outline: a default subagent in a workflow of <subagents> searches its own lane and its launch
    Given the workflow run "r7" of <subagents> default subagents, among them "agent-a05", launched under the main agent's plan "plan: wire the login form"
    And its own lane, the launch of "r7" and its script each hold a row mentioning "login", and every other subagent of "r7" holds a row mentioning "login"
    And a store holding the lanes of default subagents of earlier, unrelated workflows, each mentioning "login"
    When "agent-a05" searches "login" without asking for more
    Then the reply "agent-a05" receives draws on its own lane, the launch of "r7", the script captured with the launch and the plan "plan: wire the login form"
    And the reply carries no row of any other subagent of "r7" or of any other workflow
    And the reply "agent-a05" receives says its own lane and the launch of "r7" were searched

    Examples:
      | subagents |
      | 1         |
      | 64        |
      | 1000      |

  @D545
  Scenario: a default subagent asking by name reaches its run's other subagents or the whole store
    Given the workflow run "r7" of 64 default subagents, among them "agent-a05" and "agent-a06", whose lane mentions "CSRF token mismatch"
    And an earlier workflow run "r3" whose default subagent's lane mentions "CSRF token mismatch"
    When "agent-a05" searches "CSRF token mismatch" asking for its run "r7" by name
    Then the reply "agent-a05" receives carries the row of "agent-a06" that mentions "CSRF token mismatch"
    When "agent-a05" searches "CSRF token mismatch" asking for the whole store by name
    Then the reply "agent-a05" receives carries the row of the run "r3" that mentions "CSRF token mismatch"

  @D545
  Scenario: a workflow subagent of a named agent type searches its role's earlier trail and the plan as today
    Given the workflow run "r7" whose subagent "agent-a08" is of the agent type "tester"
    And an earlier tester subagent whose trail mentions "login form fixtures", and the main agent's plan "plan: wire the login form"
    When "agent-a08" searches "login" without asking for more
    Then the reply "agent-a08" receives carries the earlier tester's trail and the plan

  @D546
  Scenario: a default subagent's search does not return every default subagent of every workflow
    Given the workflow run "r7" with the default subagent "agent-a05", whose own lane holds the one row "login form fixture written" that mentions "login", its launch, script and plan mentioning no "login"
    And 3 earlier workflow runs whose 192 default subagents' lanes mention "login"
    When "agent-a05" searches "login" without asking for more
    Then the reply "agent-a05" receives holds 1 hit, its own row "login form fixture written"

  @D551
  Scenario Outline: a match only in a trail of a run of <subagents> leaves breadcrumbs naming the <lanes> lanes that hold it
    Given the finished workflow run "r7" of <subagents> subagents in which <lanes> subagent lanes hold a tool call whose output mentions "CSRF token mismatch"
    And no summary and no row of the main agent's mentions it
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply returns no hit of its own
    And the main agent's search reply leaves breadcrumbs naming the run "r7" and the <lanes> lanes that hold a match, each by its id and its label when known

    Examples:
      | subagents | lanes |
      | 1         | 1     |
      | 64        | 1     |
      | 64        | 3     |
      | 1000      | 1     |

  @D551
  Scenario: the main agent's search returns its own rows and the summaries and points into the trail for the rest
    Given the finished workflow run "r7" of 64 subagents
    And the main agent's note "CSRF token mismatch seen in staging" and the subagent "agent-a01"'s summary "CSRF token mismatch traced to login.ts"
    And the subagent "agent-a17" labeled "reviewer", whose tool call's output holds the only match for "CSRF token mismatch" in a subagent's trail
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply returns the note and the summary as hits
    And the main agent's search reply returns no tool call of "agent-a17" as a hit
    And the main agent's search reply names "agent-a17" with "reviewer", the way to search that one lane and the way to read the run "r7"

  @D551
  Scenario: breadcrumbs count the matches in subagents' trails for each run, and lanes too many to name are counted
    Given the finished workflow run "r7" of 1000 subagents in which 900 subagent lanes each hold one match for "CSRF token mismatch", too many to name in the reply
    And the finished workflow run "r8" in which 5 subagent lanes, "agent-b01" to "agent-b05", each hold one match for "CSRF token mismatch" in a trail
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply says 900 more matches lie in subagents' trails of "r7" and 5 in "r8"
    And the main agent's search reply counts 900 lanes of "r7" holding a match and names none of them
    And the main agent's search reply gives the way to read the run "r7"
    And the main agent's search reply names the 5 lanes of "r8" by id, "agent-b01" to "agent-b05"

  @D551
  Scenario: a search with no match anywhere says so
    Given a store in which no row holds "CSRF token mismatch"
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply says no match lies anywhere in the store

  @D552
  Scenario: a match held only in a subagent's trail does not come back as a bare empty result
    Given the finished workflow run "r7" whose subagent "agent-a17" holds the only match for "CSRF token mismatch", in a tool call's output
    When the main agent searches "CSRF token mismatch" without asking for the whole store
    Then the main agent's search reply says 1 more match lies in the lane "agent-a17" of the run "r7"

  @D556 @D631
  Scenario Outline: every ordinary search reply ends with a count of <nosummary> lanes with no summary, <notended> not yet ended
    Given a store holding <nosummary> subagent lanes that have no summary, <notended> of them not yet ended, among lanes that have one
    And the main agent's own note "login form wired" is the only row in the store that mentions "login"
    When the main agent makes an ordinary search for "login"
    Then the main agent's search reply ends with one line saying <saying>
    And the main agent's search reply names none of the <nosummary> lanes
    And the main agent's search reply returns the note "login form wired" as its 1 hit

    Examples:
      | nosummary | notended | saying                                                |
      | 0         | 0        | that no lane lacks a summary, and nothing on how to list any |
      | 3         | 3        | 3 lanes have no summary, 3 of them not yet ended, and how to list them |
      | 349       | 3        | 349 lanes have no summary, 3 of them not yet ended, and how to list them |
      | 5000      | 40       | 5000 lanes have no summary, 40 of them not yet ended, and how to list them |

  @D556
  Scenario: the list of lanes with no summary is a request of its own, narrowed by time, type, label, run and outcome
    Given a store holding 349 subagent lanes that have no summary
    And among them "agent-a33" of the type "reviewer" in the run "r7", started at 14:05 and ended at 14:20 holding 48 rows, stopped leaving no summary
    And a lane of the type "reviewer" started at 15:10 and a lane of the type "tester" started at 14:10, both with no summary
    And 3 of them in the run "r7" not yet ended and 4 in "r7" ended without a stop event
    And 2 of them labeled "security pass"
    When the main agent asks for the list of lanes that have no summary, narrowed to 14:00 to 14:30 and the agent type "reviewer"
    Then the main agent receives "agent-a33" with its type "reviewer", its run "r7", its start 14:05 and end 14:20, 48 rows and the outcome "stopped leaving no summary"
    And the main agent receives no lane that started outside 14:00 to 14:30 or of another type
    And the list the main agent receives holds "agent-a33" and neither the "reviewer" lane started at 15:10 nor the "tester" lane started at 14:10
    When the main agent asks for the list of lanes that have no summary, narrowed to the run "r7" and the outcome "ended without a stop event"
    Then the main agent receives the 4 lanes of "r7" that ended without a stop event and no other
    When the main agent asks for the list of lanes that have no summary, narrowed to the label "security pass"
    Then the main agent receives the 2 lanes labeled "security pass" and no other

  @D554
  Scenario: a search that misses everywhere carries the count line alone, and more words find the record
    Given the record says "CSRF token mismatch" and the developer asks about "the login bug"
    And a store holding 349 subagent lanes that have no summary, 3 of them not yet ended
    When the main agent searches "login bug" and the search finds no match anywhere in the store
    Then the main agent's search reply says plainly that nothing matched anywhere
    And the main agent's search reply ends with the line counting 349 lanes with no summary and 3 not yet ended
    And the main agent's search reply carries no list of runs or lanes to walk and no other words to search
    When the main agent searches "login bug CSRF token"
    Then the main agent's search reply returns the row that says "CSRF token mismatch"

  @D590
  Scenario: the breadcrumbs and the count line go to a session's own agent and to no subagent
    Given a session in the worktree "subproject" that launched the finished workflow run "r7", whose subagent "agent-a17" holds the only match for "CSRF token mismatch" in a tool call's output
    And 349 subagent lanes that have no summary
    And the subagent "agent-a05" of the run "r7", and a tester subagent the Agent tool started
    When the worktree session's own agent searches "CSRF token mismatch" without asking for the whole store
    Then the worktree session's agent's search reply names "agent-a17" as a breadcrumb
    And that reply ends with the line counting 349 lanes with no summary
    When "agent-a05" searches "CSRF token mismatch" without asking for more
    Then the reply "agent-a05" receives names no lane as a breadcrumb and carries no line counting lanes with no summary
    When the tester searches "CSRF token mismatch" without asking for more
    Then the reply the tester receives names no lane as a breadcrumb and carries no line counting lanes with no summary

  @D646
  Scenario: a search whose caller cannot be told is answered as the session's own agent's
    Given a session whose own agent and the workflow run "r7" of 64 default subagents, among them "agent-a05", are live at once
    And the main agent's note "CSRF token mismatch seen in staging", the subagent "agent-a01"'s summary "CSRF token mismatch traced to login.ts", and the subagent "agent-a17"'s tool call whose output mentions "CSRF token mismatch"
    And 349 subagent lanes that have no summary
    When a search for "CSRF token mismatch" comes from an agent of that session the journal cannot tell
    Then the search reply returns the note and the summary as hits, and no tool call of "agent-a17"
    And the search reply names "agent-a17" as a breadcrumb and ends with the line counting 349 lanes with no summary
    And the search reply says the caller could not be told, and that this is why it was answered so
    When "agent-a05" searches "CSRF token mismatch" and the journal can tell it is that default subagent
    Then the reply "agent-a05" receives says its own lane and the launch of "r7" were searched, names no lane as a breadcrumb and carries no line counting lanes with no summary

  @D567
  Scenario Outline: a default handoff from <runs> workflow runs of <subagents> subagents keeps the <briefed> briefed summaries and leaves <left> out
    Given developer A's store holding the chapter summary "plan: wire the login form; next: write its tests" and the summary "12 tests pass, CSRF fails" of a tester the Agent tool started
    And <runs> workflow runs with <subagents> subagents between them, each with a summary, <briefed> of which worked under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds the chapter summary, the tester's summary and the <briefed> briefed subagents' summaries
    And the file A commits holds <runs> run lines, each with the run's id, its label when known, when it ran and its counts
    And the tool's reply says <left> workflow subagents' summaries were left out and how to export a run
    And the tool's reply carries no warning

    Examples:
      | runs | subagents | briefed | left |
      | 1    | 1         | 0       | 1    |
      | 2    | 1000      | 3       | 997  |
      | 2    | 3         | 3       | 0    |
      | 10   | 10000     | 3       | 9997 |

  @D567
  Scenario: a default handoff holds no unbriefed workflow subagent's summary, structured reply or final message alike
    Given developer A's store holding the workflow run "r7" whose subagent "agent-a01" ended with a structured reply naming "CSRF" and "agent-a02" with the final message "login.ts sets no CSRF header", neither under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds neither the reply of "agent-a01" nor the final message of "agent-a02"

  @D568
  Scenario: a default handoff does not commit every workflow subagent's structured reply unwarned
    Given developer A's store holding the workflow run "r7" of 64 subagents, each ending with a structured reply, none under a brief
    When A exports a handoff without choosing a form
    Then the file A commits holds none of the 64 structured replies, and the tool's reply says 64 were left out

  @D589
  Scenario Outline: a workflow run's default export of <subagents> subagents says how many replies it holds
    Given the workflow run "r7" of <subagents> subagents, each with a summary, most of them structured replies
    When an agent exports the run "r7" in its default form through the tools
    Then the file written holds each of the <subagents> subagents' summaries, as any run's default export does
    And the tool's reply says the file holds <subagents> subagents' replies and that they can quote whatever those subagents saw
    And the file is written on that one call and the tool's reply asks no acknowledgement

    Examples:
      | subagents |
      | 1         |
      | 64        |
      | 1000      |

  @D591
  Scenario: a workflow subagent's prompt travels only in a whole export
    Given a store holding the workflow run "r7" whose subagent "agent-a01" was given the prompt "review login.ts for CSRF"
    When the developer exports the whole journal
    Then the tool's reply carries the warning that captured tool output can hold secrets, tokens and keys, and the file is written only after it
    And the file written holds the prompt "review login.ts for CSRF"
    When developer A exports a handoff without choosing a form
    Then the file A commits does not hold the prompt "review login.ts for CSRF"
    When the developer exports the run "r7" in its default form
    Then the file written does not hold the prompt "review login.ts for CSRF"

  @D479
  Scenario: a harness reads a workflow's run by the means it reads its own
    Given the harness's run "r1" whose key "login-form" holds checkpoint number 4
    And the workflow run "r7" in the same store, of 3 subagents, each with a summary and each lane holding 2 tool calls, its subagent "agent-a07" having worked under a brief naming the run "login-rework" and the key "search-box", and written checkpoint number 2 there
    When a harness with no model asks for the checkpoint in effect under the key "search-box" on the run "login-rework"
    Then the harness receives checkpoint number 2 with the writer "agent-a07" and the run's facts beside it
    And the harness sees the workflow launch "r7" named beside the leg of "agent-a07"
    When a harness with no model asks for the checkpoint in effect under the key "login-form" on the run "r1"
    Then the harness receives checkpoint number 4 of "r1" and nothing of "r7"
    When a harness exports the run "r7" without naming a form
    Then the file the harness receives is the run's skeleton holding the 3 subagents' summaries, its head naming the form
    When a reader runs plain SQL against the store file for the run "r7"
    Then the reader sees each row of "r7" naming its writer, its moment and its subagent's lane, and every lane naming the run "r7"

  @D481
  Scenario: the session after a /clear reads what each subagent of a running workflow was doing, each apart
    Given the workflow run "r7" of 3 subagents still open, "agent-a01" ended with its summary and "agent-a02" and "agent-a03" not yet ended, each lane holding its own tool calls
    And the client sent for it, before the developer typed /clear, 3 starts, 1 stop and 12 tool calls
    When the developer asks the session after the /clear to reorient and its agent reads the run "r7"
    Then the agent that reads the run sees each of "agent-a01", "agent-a02" and "agent-a03" with its own lane, every row in it written by that subagent
    And the agent sees the main agent's rows from before the /clear in the main lane, apart from the subagents'
    When the session after the /clear reads the store
    Then a reader of the store by plain SQL finds the 3 starts, the 1 stop and the 12 tool calls, each naming its writer

  @D482
  Scenario: no subagent's row reads as another's after a /clear
    Given the workflow run "r7" of 3 subagents still open, "agent-a01" having made 3 tool calls, "agent-a02" 4 and "agent-a03" 5, and the developer typed /clear
    When the developer asks the session after the /clear to reorient and its agent reads the run "r7"
    Then the agent that reads the run sees 3 tool calls under "agent-a01", 4 under "agent-a02" and 5 under "agent-a03", each naming its own subagent as writer
