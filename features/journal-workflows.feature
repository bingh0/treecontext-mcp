Feature: Workflows — a dynamic workflow journaled as one run, each subagent in a lane of its own

  A workflow the main agent launches through Claude Code's Workflow tool
  is one run, opened at the launch with no brief and closed when its
  result arrives, by nobody's call. Each subagent has a lane of its own
  that names the run, and every row in it names that one subagent as its
  writer. Identical calls and identical notes keep a row in every lane
  that made them. A subagent's summary is its final message or its
  structured reply, and every subagent reads as exactly one of three
  outcomes: ended with a summary, stopped leaving no summary, or ended
  without a stop event. The client's failure event settles a subagent at
  once; a resumed subagent is live again in its one lane; a stall's
  restart is a subagent of its own, and where the client's own files join
  it to the attempt it replaces the read says so as extra detail. A
  subagent's start carries one line, its prompt is kept where it can be
  found, and every agent's history rebuilds from the store alone.

  Rulings D328, D483, D484, D485, D487, D488, D492, D493, D494, D495, D509,
  D510, D511, D512, D513, D514, D517, D521, D523, D525, D526, D527, D533,
  D536, D537, D560, D561, D593, D594, D607, D608, D609, D647, D651,
  D653 of the beta.5 interview, 2026-11-15 to 2026-11-18.
  Every Then here reads the store, the context a hook emits, the line the journal emits beside a workflow's result, or a tool's reply, never a live reply.

  # Lanes and membership

  @D487 @D521
  Scenario: a workflow of 0 default subagents is one run with no lane
    Given a Claude Code session in the main checkout, with no brief written
    When the main agent launches the workflow "audit" whose script runs 0 default subagents of agent type "workflow-subagent"
    And the workflow's result arrives in the conversation
    Then a reader of the store by plain SQL finds exactly one run for "audit", opened at the launch, with no brief
    And the reader finds that run closed at the result
    And an agent that reads that run sees it list 0 lanes
    And the line the journal emits beside the workflow's result says the run has 0 subagents

  @D487 @D521
  Scenario Outline: a workflow of <subagents> default subagents making <calls> tool calls each is one run with a lane for each subagent
    Given a Claude Code session in the main checkout, with no brief written
    When the main agent launches the workflow "audit" whose script runs <subagents> default subagents of agent type "workflow-subagent", each making <calls> tool calls and ending with a final message
    And the workflow's result arrives in the conversation
    Then a reader of the store by plain SQL finds exactly one run for "audit", opened at the launch, with no brief
    And the reader finds that run closed at the result
    And an agent that reads that run sees it list <subagents> lanes, each subagent ended with a summary
    And a reader of the store by plain SQL finds in each of those lanes <calls> tool call rows and one summary row
    And the line the journal emits beside the workflow's result says the run has <subagents> subagents

    Examples:
      | subagents | calls |
      | 1         | 1     |
      | 3         | 2     |

  @D487
  Scenario: each subagent of a workflow keeps a lane of its own, named for the run and closed by nobody's call
    Given a Claude Code session whose main agent makes 3 tool calls of its own while the workflow "audit" runs
    And the workflow's 3 default subagents "a1", "a2" and "a3" each make 2 tool calls and end with the final messages "done1", "done2" and "done3"
    And no agent has made a call to close the run
    When the workflow's result arrives
    Then a reader of the store by plain SQL finds the lane of "a1" holding its own 2 tool calls and its summary, and no row of "a2", "a3" or the main agent
    And the reader finds each of the 3 rows in the lane of "a2" naming its writer as the subagent "a2" of the run for "audit"
    And an agent that reads the run for "audit" sees the run list the lanes of "a1", "a2" and "a3"
    And a reader of the store by plain SQL finds each of those 3 lanes naming the run for "audit"
    And an agent that reads the run for "audit" sees it closed, listing "a1", "a2" and "a3" as ended with a summary
    And the agent, following each summary's pointer, reaches the summaries "done1", "done2" and "done3" of "a1", "a2" and "a3"

  @D651
  Scenario: a workflow subagent run in a temporary worktree of its own keeps its rows in its own lane
    Given the workflow "audit" whose script runs the subagent "a1" in a temporary worktree of its own and the subagent "a2" in the main checkout, each making 2 tool calls and ending with a final message
    When the workflow's result arrives
    Then a reader of the store by plain SQL finds the lane of "a1" holding its 2 tool call rows and its summary, naming the run for "audit", as the lane of "a2" does
    And the reader finds 2 lanes for the run's subagents and none named for the worktree
    And an agent that reads the lane of "a1" sees, as extra detail, that "a1" ran in a temporary worktree
    And the agent that reads the run sees "a1" and "a2" each ended with a summary, the run counting 2 subagents

  @D488
  Scenario: a workflow's subagents never sit together under one writer name with nothing telling them apart
    Given the workflow "audit" whose 3 default subagents "a1", "a2" and "a3", each of agent type "workflow-subagent", each made 2 tool calls
    When a reader of the store by plain SQL looks for the rows of "a3"
    Then the reader finds 2 tool call rows written by "a3", each naming "a3" as its writer, and each tool call row of "a1" and "a2" naming its own subagent
    And the reader finds 3 lanes, each naming the run for "audit"

  @D517
  Scenario: a workflow's run names the main agent as its opener and no agent as its closer
    Given a workflow "audit" launched by the main agent
    When the workflow's result arrives
    Then an agent that reads the run for "audit" sees the main agent named as its opener
    And the same agent sees the run read as closed by the workflow finishing, with no agent named as its closer

  # Identical calls and identical notes

  @D509 @D510
  Scenario Outline: <subagents> subagents making the identical call keep <subagents> rows, one in each lane
    Given a workflow of <subagents> default subagents, each of which reads the file "src/auth.ts" with the identical tool call and ends with a final message
    And the main agent reads "src/auth.ts" with the identical tool call within the dedup window
    And the subagent "a1" reads "src/auth.ts" with the identical tool call a second time within the dedup window
    When the workflow's result arrives
    Then a reader of the store by plain SQL finds a row for that call in each of the <subagents> subagents' lanes, each naming its own subagent as the writer and carrying its own time
    And the reader finds one row for that call in the main agent's lane and two in the lane of "a1", each with its own call id

    Examples:
      | subagents |
      | 2         |
      | 3         |

  @D511 @D802
  Scenario Outline: <subagents> workflow subagents writing "no issues found" leave a row in each lane
    Given a workflow of <subagents> subagents, each of which writes a note to the journal with the identical text "no issues found"
    When each of them inserts its note
    And the subagent "a1" inserts the note "no issues found" a second time, once the journal has confirmed that "a1" wrote the first
    Then a reader of the store by plain SQL finds a row holding "no issues found" in each of the <subagents> subagents' lanes, each with its own writer and time
    And a search of the whole store for "no issues found" returns a hit for each subagent, each naming its subagent
    And the insert reply each subagent receives for its first insert says a row was stored in its own lane
    And a reader of the store by plain SQL finds in the lane of "a1" its first row and, written in a call with no record of its caller while the journal could not tell which agent was writing, the row of its second insert, marked as a twin of the first and naming it

    Examples:
      | subagents |
      | 1         |
      | 2         |

  @D537 @D802
  Scenario Outline: <subagents> Agent-tool subagents and the main agent writing "no issues found" leave <rows> rows, one in each lane
    Given a session with no workflow whose main agent starts <subagents> subagents with the Agent tool
    When each subagent and the main agent inserts a note with the identical text "no issues found"
    And the main agent inserts the note "no issues found" a second time, once its subagents have stopped and the journal has confirmed that the main agent wrote the first
    Then a reader of the store by plain SQL finds <rows> rows holding "no issues found", one in each subagent's lane and one in the main agent's lane, each with its own writer and time
    And the reader finds one row holding "no issues found" in the main agent's lane and one in each subagent's lane

    Examples:
      | subagents | rows |
      | 1         | 2    |
      | 2         | 3    |

  @D835 @D802
  Scenario Outline: <subagents> workflow subagents whose calls carry their own record are each told at the call, and a repeat leaves one row
    Given a workflow of <subagents> subagents, each of which writes a note to the journal with the identical text "no issues found", each call carrying its own record of its caller
    When each subagent inserts its note
    And the subagent "a1" inserts the note "no issues found" a second time
    Then the insert reply each subagent receives for its first insert names that subagent as the writer, told by the call's own record
    And a reader of the store by plain SQL finds each first note in its writer's own lane before the call's echo is captured
    And a reader of the store by plain SQL finds the lane of "a1" holding one row with "no issues found", the row the reply to its second insert names

    Examples:
      | subagents |
      | 1         |
      | 2         |

  @D836 @D802
  Scenario: Agent-tool subagents and the main agent whose calls carry their own record leave one row in each lane
    Given a session with no workflow whose main agent starts 2 subagents with the Agent tool, each call carrying its own record of its caller
    When each subagent and the main agent inserts a note with the identical text "no issues found", the subagents while both are live
    And the main agent inserts the note "no issues found" a second time
    Then the insert reply each subagent receives names that subagent as the writer, and the main agent's names the main agent, each told by the call's own record
    And a reader of the store by plain SQL finds one row holding "no issues found" in the main agent's lane and one in each subagent's lane

  @D512 @D802
  Scenario: a subagent's note whose text another lane holds is never left out of its lane
    Given the workflow subagent "a1" whose lane holds the note "no issues found"
    When the workflow subagent "a2" inserts the note "no issues found"
    Then a reader of the store by plain SQL finds the lane of "a2" holding 1 row with "no issues found", written by "a2"
    And the reader finds the lane of "a1" still holding its own 1 row with "no issues found", written by "a1"

  @D796
  Scenario: a file of notes with no ids imported twice lands once, even over a note whose writer is still a guess
    Given a store holding the note "no issues found" written by a workflow subagent in a call with no record of its caller, the journal not yet having confirmed who wrote it
    And a file holding the note "no issues found" with no id
    When the file is imported twice
    Then a reader of the store by plain SQL finds one row holding "no issues found"

  # The journal catches up at the next drain after the result, and loses nothing

  @D513 @D1490
  Scenario: when the result of 1 subagent of 1 tool call arrives, its line counts the whole run
    Given a workflow of 1 default subagent, making 1 tool call and ending with a final message
    When the workflow's result arrives and the line beside it is put together
    Then the line the journal emits beside the workflow's result counts 1 subagent ended with a summary
    And an agent that reads the run after the next drain of a treecontext server open on the store sees 1 lane, holding 1 tool call row and its summary
    And an agent that reads the lane of any one subagent after that drain sees that lane holding its 1 tool call row and its summary

  @D513 @D1490
  Scenario: a headless session that exits as soon as its workflow finishes loses nothing, its last tool calls becoming rows at the next drain of a server open on the store
    Given a headless session that launches a workflow of 3 default subagents, each making 2 tool calls, the second writing the note "no issues found"
    And the workflow subagent "a1" that has just inserted its note
    When a reader of the store exports that note before its writer is confirmed
    And the workflow's result arrives and the session exits at once
    Then the reader sees the note, written in a call with no record of its caller, marked as provisionally attributed
    And a reader of the store by plain SQL, after the next drain of a treecontext server open on the store, finds all 3 lanes, each holding its 2 tool calls, its note and its summary

  @D514 @D1490
  Scenario: a headless run that exited with no server open on its store loses no row, its last tool calls becoming rows when the next server starts, each at its event's moment
    Given a headless session that launched a workflow of 1 default subagent, making 1 tool call and ending with a final message, and exited as soon as it finished, no treecontext server being open on its store
    When a later session starts in the same checkout and its server drains the store
    Then a reader of the store by plain SQL finds the run's 1 tool call row and 1 summary row, each dated at the moment its hook received its event, before the later session's start

  # Two workflows at once, and a workflow inside a workflow

  @D525
  Scenario Outline: workflows of <a> and <b> subagents running at once keep two runs, each lane naming its own
    Given the main agent launches workflow "A" with <a> subagents and, while it runs, workflow "B" with <b> subagents
    And every subagent of "A" is still working when the result of "B" arrives
    When the result of "B" arrives
    Then a reader of the store by plain SQL finds two runs, each subagent's lane naming its own workflow's run and no other
    And the line the journal emits beside the result of "B" counts <b> subagents
    And an agent that reads the run for "A" sees it open, listing <a> subagents, each "not yet ended"
    And the reader of the store by plain SQL finds the run for "B" closed at its result

    Examples:
      | a    | b |
      | 3    | 2 |
      | 1    | 2 |

  @D525
  Scenario: two overlapping workflows keep identical calls apart and each closes its own run
    Given workflow "A" with 3 subagents and workflow "B" with 2 subagents running at once
    And the subagent "a1" of "A" and the subagent "b1" of "B" read the file "src/auth.ts" with the identical tool call at the same moment
    When the result of "B" arrives, and then the result of "A"
    Then a reader of the store by plain SQL finds one row for that call in the lane of "a1" and one in the lane of "b1"
    And an agent that reads the run for "A" sees it closed, listing 3 subagents ended
    And the line the journal emits beside the result of "A" counts 3 subagents

  @D526
  Scenario: one of two overlapping workflows finishing neither lists nor settles the other's subagents
    Given workflow "A" with the 3 subagents "a1", "a2" and "a3" and workflow "B" with the 2 subagents "b1" and "b2" running at once
    And every subagent of "A" is still working when the result of "B" arrives
    When the result of "B" arrives
    Then an agent that reads the run for "A" sees exactly 3 subagents listed, "a1", "a2" and "a3"
    And the same agent reading the run for "B" sees exactly 2 subagents listed, "b1" and "b2"
    And an agent that reads the run for "A" sees each of "a1", "a2" and "a3" "not yet ended"

  @D527
  Scenario Outline: a workflow of <outer> subagents running a workflow of <inner> is one run of <total> subagents
    Given workflow "A" that starts <outer> subagents of its own and runs the saved workflow "B" as one of its steps, which starts <inner>
    When the result of "A" arrives
    Then a reader of the store by plain SQL finds one run for the launch, listing <total> subagents
    And the reader finds no run opened for "B"

    Examples:
      | outer | inner | total |
      | 2     | 3     | 5     |
      | 0     | 1     | 1     |
      | 1     | 0     | 1     |

  @D527
  Scenario: the inner workflow's grouping is extra detail, shown where found and unknown where not
    Given two launches of workflow "A", each starting 2 subagents and running the saved workflow "B", which starts 3
    And in the first launch the journal can find that "B" started the subagents "b1", "b2" and "b3", and in the second no event tells the subagents of "B" from those of "A"
    When an agent reads both runs
    Then the agent sees in the first run, as extra detail, "b1", "b2" and "b3" named as started by "B"
    And the agent sees in the second run, as extra detail, that which of the 5 subagents "B" started is unknown
    And the agent sees each run list 5 subagents, each with its own lane, and the same outcome counts

  # Summaries

  @D492
  Scenario: a structured reply or a plain final message is the subagent's summary, found through the run
    Given a workflow whose script asks the subagent "a1" for a structured reply
    And "a1" first writes the remark "checking the login form." and then gives the structured reply with the field "verdict" set to "CSRF token mismatch"
    And the subagent "a2" ends with the final message "no issues found" and no structured reply
    When "a1" and "a2" stop
    Then a reader of the store by plain SQL finds the summary row of "a1" holding that structured reply whole, byte for byte as the script received it
    And a reader of the store by plain SQL finds the remark "checking the login form." in the lane of "a1" as part of its history
    And the reader finds the summary row of "a1" not holding the remark
    And a reader of the store by plain SQL finds the summary row of "a2" holding "no issues found"
    And an agent that reads the run sees "a1" and "a2" listed as ended with a summary
    And the agent, following each summary's pointer, reaches the structured reply as the summary of "a1" and "no issues found" as the summary of "a2"

  @D493
  Scenario: a subagent whose last act was a structured reply is never left without a summary row
    Given a workflow subagent "a1" that wrote the remark "checking the login form." and then gave a structured reply
    When "a1" stops
    Then a reader of the store by plain SQL finds 1 summary row for "a1", holding the structured reply whole
    And the reader finds the remark "checking the login form." in the lane of "a1" as a row of its history, apart from that summary row

  @D483
  Scenario: a subagent's final message alone is its summary, and a closing summary of its own is kept on top
    Given a workflow subagent "a1" that made 4 tool calls and ended with the final message "2 files changed", writing no chapter and no checkpoint
    And a workflow subagent "a2" that wrote a chapter summary reading "auth reviewed; CSRF gap found" and then ended with the final message "CSRF token mismatch"
    When a later session queries the lane of "a1" and exports its last row
    And a reader of the store by plain SQL reads the lane of "a2"
    Then the later session's query reply holds the 4 tool calls and the summary "2 files changed"
    And the exported last row holds the final message "2 files changed"
    And the reader finds the chapter "auth reviewed; CSRF gap found" and the summary "CSRF token mismatch" both in the lane

  @D484
  Scenario: a workflow subagent's lane can still be queried after it ended, its very end included
    Given a workflow subagent "a1" that made 4 tool calls and ended with the final message "2 files changed" an hour ago
    When a later session queries the lane of "a1"
    Then the later session's query reply holds the 4 tool call rows of "a1", then the row of the client's hand-back call, and, after them, the row with "2 files changed", the last the lane holds

  # The three outcomes of a subagent

  @D494
  Scenario Outline: a turn-limited subagent of <calls> tool calls and one that ended before any call are settled when the workflow finishes, none left running
    Given a workflow of 3 subagents: "a1" ends with a final message; "a2" is refused the command it was told to run, so makes no tool call, with no stop event and no failure event sent, for a cause the client does not state; "a3" makes <calls> tool calls, hits its turn limit, and no stop event is sent, its transcript ending with the result of its last tool call
    And the client states no reason for "a2" or "a3"
    When the workflow's result arrives in the conversation
    Then an agent that reads the run sees "a1" ended with a summary, and "a2" and "a3" each "ended without a stop event", settled at the moment the workflow finished
    And the agent sees none of the 3 reading as running
    And a reader of the store by plain SQL finds the lane of "a3" still holding its <calls> tool call rows
    And an agent that reads the lane of "a2" sees it hold one row, the command the client refused, with the client's words as its output, and no other row
    And a reader of the store by plain SQL finds no summary row for "a2"
    And a reader of the store by plain SQL finds no summary row for "a3", its transcript ending with the result of its last tool call and holding no final message
    And an agent that reads the run sees "a2" and "a3" each as having no summary because it ended without a stop event
    And an agent that reads the run sees the run closed, counting 1 ended with a summary and 2 ended without a stop event
    And an agent that reads the run sees "a2" and "a3" each read as "ended without a stop event" with no reason beside either

    Examples:
      | calls |
      | 1     |
      | 4     |

  @D494
  Scenario: a subagent the client's failure event names is settled when that event arrives, not when the workflow finishes
    Given a workflow of 8 subagents still running, whose subagent "a2" ends before making any tool call
    When the client's failure event arrives naming "a2" and the error "model_not_found", before the workflow's result
    Then an agent that reads the run, before the workflow's result arrives, sees "a2" read as "ended without a stop event", settled at the moment the failure event arrived

  @D647
  Scenario: a failure event naming no subagent is kept as one row in the main agent's lane and settles nothing
    Given a session whose main agent launched the workflow "audit" of 3 subagents, "a1", "a2" and "a3", all still working, and started the subagent "explorer" with the Agent tool, still working
    When the client's failure event arrives naming no subagent, the main agent's own turn having failed with the error "model_not_found"
    Then a reader of the store by plain SQL finds 1 row in the main agent's lane saying the turn failed, with "model_not_found" as the client's words
    And the reader finds the run for "audit" still open, with "a1", "a2" and "a3" each still live, and "explorer" still live, none of them settled or retired
    And the reader finds the main agent's session reading as not ended

  @D495
  Scenario: a subagent that never sent a stop event is neither left running nor given what nobody stated
    Given a workflow of 3 subagents: "a1" and "a3" end with a final message, and "a2" never sent a stop event, the client stating no reason
    When the workflow's result arrives and an agent reads the run a day later
    Then the agent that reads the run sees "a2" read as "ended without a stop event", the run counting 2 ended with a summary and 1 ended without a stop event
    And a reader of the store by plain SQL finds 2 summary rows in the run, those of "a1" and "a3"
    And the reader finds the record of "a2" carrying its outcome "ended without a stop event" with no reason recorded beside it

  @D536
  Scenario Outline: <summary> with a summary, <nosummary> leaving none and <nostop> without a stop event are counted apart
    Given a workflow in which <summary> subagents end with a final message, <nosummary> stop having left no final message and no structured reply, and <nostop> are refused by the model before their first turn with no stop event sent, the client stating the reason "model_not_found" for each
    When the workflow's result arrives
    Then the line the journal emits beside the result counts <summary> "ended with a summary", <nosummary> "stopped leaving no summary" and <nostop> "ended without a stop event"
    And an agent that reads the run sees the same three counts, <summary>, <nosummary> and <nostop>
    And the agent sees "model_not_found" beside each of the <nostop> refused subagents, marked as the client's words

    Examples:
      | summary | nosummary | nostop |
      | 1       | 1         | 2      |
      | 0       | 0         | 1      |
      | 1       | 0         | 0      |

  @D536
  Scenario: a stalled subagent and one that stopped leaving no summary read as one of the three outcomes by the same test
    Given a workflow subagent "a2" that made 4 tool calls, gave 5 structured replies the schema refused, and stopped having left no final message and no structured reply
    And a workflow subagent "a3" that stalled, and each restart the client made of it, up to the attempts the client allows, stalled too, none of them sending a stop event
    When the workflow's result arrives
    Then a reader of the store by plain SQL finds no summary row for "a2", its 4 tool call rows and the 5 refused replies in its lane
    And an agent that reads the lane of "a2" sees it say "stopped leaving no summary"
    And an agent that reads the run sees "a3" and every restart of it each read as "ended without a stop event" and as no other outcome

  # The client's failure event, a resumed subagent, a stall's restart

  @D607
  Scenario: the client's failure event settles a subagent at once as ended without a stop event
    Given a workflow of 8 subagents still running, whose subagent "a2" is refused by the model before its first turn
    And a subagent "explorer" the main agent started with the Agent tool, which is refused by the model before its first turn
    When the client's failure events arrive, one naming "a2" and the error "model_not_found", one naming "explorer" and the error "model_not_found"
    Then an agent that reads the run, before the workflow's result arrives, sees "a2" read as "ended without a stop event", with "model_not_found" marked as the client's words
    And the agent sees no reason beside "a2" other than the client's
    And a reader of the store by plain SQL, before any session start, finds "explorer" settled as "ended without a stop event" with "model_not_found" as the client's words

  @D607 @D608
  Scenario: a subagent settled by a failure event that acts again under the same id is live again
    Given an Agent-tool subagent "explorer" settled as "ended without a stop event" by the client's failure event
    When the client starts "explorer" again under the same id and it makes a tool call
    Then an agent that reads the lane of "explorer" sees it live, with the new tool call after a marked point where it was resumed

  @D608
  Scenario: a resumed subagent keeps its one lane and is counted once
    Given a subagent "explorer" the Agent tool started, that ended with the summary "found 2 callers" and is settled
    When the main agent sends "explorer" a message and the client starts it again under the same id
    Then a reader of the store by plain SQL finds one lane for "explorer", holding a marked point where it was resumed
    And an agent that reads the session's subagents sees "explorer" counted once, as live

  @D608
  Scenario: a resumed subagent's outcome and summary are those of its latest ending
    Given a subagent "explorer" the Agent tool started, that ended with the summary "found 2 callers" and was resumed under the same id
    When "explorer" ends again with the final message "found 3 callers"
    Then an agent that reads the lane of "explorer" sees it ended with the summary "found 3 callers"
    And the agent that reads the lane of "explorer" sees "found 2 callers" still in the lane as history, before the marked point where it was resumed

  @D609
  Scenario: a resumed subagent's work never lands in a second lane, nor reads as ended while it writes
    Given a subagent "explorer" the Agent tool started, settled after it ended at its turn limit
    When the client starts "explorer" again under the same id and it makes 1 tool call
    Then a reader of the store by plain SQL finds exactly 1 lane for "explorer", holding the 1 new tool call after the marked point where it was resumed
    And an agent that reads the lane of "explorer" when the resumed subagent's first tool call has been captured sees "explorer" read as live

  @D523
  Scenario: where the client's own run file joins a stalled attempt and its restart, the read says so as extra detail
    Given a stalled workflow subagent "a1" and its restart "a1-retry", given the same key and label in the client's own run file, and the workflow's result has arrived
    When an agent reads the workflow's run
    Then the agent sees, as extra detail, that "a1" and "a1-retry" are one piece of work
    And the agent sees "a1" still read as "ended without a stop event" and "a1-retry" with its own lane

  # A subagent whose stop event never comes, outside any workflow

  @D328
  Scenario: an Agent-tool subagent whose stop event never comes is settled when the client's events show it over, never called cut
    Given a session with no workflow whose main agent started the subagent "explorer" with the Agent tool, which made 6 tool calls and stopped at its turn limit with no stop event sent
    And a headless worker the journal saw ended by a signal
    And a store holding a subagent "scout" recorded as cut because its stop event never came
    When the client's events show that "explorer" is no longer running
    Then a reader of the store by plain SQL finds "explorer" settled then as "ended without a stop event", with the moment it was noticed and the client's event as what noticed it
    And the reader finds no exit time other than the moment it was noticed, no reason the client did not state, and no summary row for "explorer"
    And an agent that reads both records sees "explorer" read as "ended without a stop event" and never as "cut"
    And the agent sees the headless worker read as "cut"
    And an agent that reads the record of "scout" sees "scout" read as "ended without a stop event"
    And a reader of the store by plain SQL finds no exit time, reason or summary added to "scout"

  @D328
  Scenario: until it is settled, a subagent whose stop event never came reads as live with its start and last write
    Given a builder leg under the run "login-rework" and the key "build", started 2 hours ago with its last write 90 minutes ago, no stop event sent and nothing yet showing it is no longer running
    When the harness looks up the key "build" on the run "login-rework"
    Then the harness sees the builder leg as live, with its start 2 hours ago and its last write 90 minutes ago in the run's facts

  @D328
  Scenario: where the client's events never show it over, the leg is settled at the next session start and the next leg recovers
    Given a reviewer leg under the key "login-form", whose client was killed partway, with no stop event sent and no event of the client's showing it is no longer running
    When its session next starts and the next reviewer leg starts under the key "login-form"
    Then a reader of the store by plain SQL finds the killed reviewer leg settled as "ended without a stop event", with the moment it was noticed and the session start as what noticed it
    And the context the subagent-start hook emits for the new reviewer says it is a recovery leg and that its predecessor ended without a stop event

  # What a subagent is told at its start

  @D485 @D1492
  Scenario: a briefed workflow subagent is told at its start who will checkpoint its key, and sent back once without the checkpoint once the key is its own
    Given a brief row for the reviewer role that names the run "r1" and the key "login-form" and names the reviewer as the one who will checkpoint it
    When a workflow launches 2 subagents of the reviewer role
    And the first reviewer writes one row under the key "login-form", so the key is its own, and stops with no checkpoint written
    And the first reviewer stops a second time, still with no checkpoint written
    And the second reviewer stops having written nothing under any key
    Then the context the subagent-start hook emits for each reviewer names the reviewer as the one who will checkpoint "login-form" at the end, and says its first write under a key of the run makes that key its own
    And the subagent-stop hook's output blocks the first reviewer's first stop once, naming the key "login-form" and the missing checkpoint
    And the subagent-stop hook's output for the first reviewer's second stop does not block it
    And the subagent-stop hook's output does not block the second reviewer's stop, and the harness looking up the key "login-form" on the run "r1" counts the second reviewer as one keyless leg

  @D485
  Scenario: a workflow subagent with no brief is neither asked for a summary nor sent back, its final message its summary
    Given a workflow subagent of agent type "workflow-subagent" with no brief
    And a workflow subagent of the named agent type "reviewer" with no brief, that ends with the final message "r1"
    When both start and stop without having written a summary of their own
    Then the context the subagent-start hook emits for the "workflow-subagent" subagent holds no line asking it for a summary
    And the context the subagent-start hook emits for "reviewer" holds no line asking it for a summary
    And the subagent-stop hook's output does not block the stop of the "workflow-subagent" subagent
    And the subagent-stop hook's output does not block the stop of "reviewer"
    And a reader of the store by plain SQL finds the summary row of "reviewer" holding "r1"

  @D593
  Scenario Outline: each of <subagents> workflow subagents is told in one line it need not run the orientation routine
    Given a session whose instructions tell every session to run the orientation routine first
    When a workflow of <subagents> subagents starts
    Then the context the subagent-start hook emits for each of the <subagents> subagents carries one line saying it need not run the orientation routine and to begin from its prompt

    Examples:
      | subagents |
      | 1         |
      | 3         |

  @D593
  Scenario: a briefed workflow subagent starts with its brief and the checkpoint in effect in front of it
    Given a run "r1" whose key "login-form" holds checkpoint number 3, and a brief row for the reviewer role naming the run "r1" and the key "login-form"
    When a workflow subagent of the reviewer role starts
    Then the context the subagent-start hook emits for the reviewer carries the brief and checkpoint number 3's text

  @D594
  Scenario: no workflow subagent told to skip the orientation routine spends its first tool calls on it
    Given a session whose instructions tell every session to orient first, and a main lane holding 2 resume pointers
    And a recorded run of a workflow of 3 subagents, each told at its start that it need not run the orientation routine, in which every one of the subagents made at least 1 captured tool call
    When a reader of the store by plain SQL reads the lanes of those 3 subagents
    Then the reader finds at least 1 captured tool call in each of the 3 lanes
    And the reader finds that in every one of those lanes the first captured tool call is a call to some tool other than the journal's status tool, export tool or query tool
    And the context the subagent-start hook emitted for each of those 3 subagents carries the one line saying it need not run the orientation routine

  # The prompt kept

  @D533
  Scenario: a subagent's prompt is kept as extra detail where found, the lane says so where not, and nothing depends on it
    Given a workflow whose script builds each subagent's prompt from data, launched twice, the subagents "auth-reviewer" and "search-reviewer" each making 3 tool calls and ending with a final message
    And in the first launch the client wrote its run record, which gives each subagent's prompt, before the workflow's result reached the journal
    And in the second launch the client was killed before the workflow's result and wrote no run record, so the only place a subagent's prompt is, is that subagent's own transcript
    When an agent reads the run of each launch
    Then an agent that reads the lane of "auth-reviewer" in the first run sees its prompt at its start, marked as extra detail
    And an agent that reads the lane of "auth-reviewer" in the second run sees "the prompt was not found" at its start
    And an agent that reads the run finds the workflow's script captured with each launch, and the label "auth-reviewer" of that subagent in each run
    And the agent sees both subagents of each run ended with a summary, each lane holding 3 tool call rows

  # Rebuilding each agent's history

  @D560
  Scenario: with 1 subagent and 2 agents writing at once, each agent's history rebuilds from the store alone
    Given a main agent that launches a workflow of 1 subagent and makes 3 tool calls of its own while it runs
    And the subagent "a1" makes 1 tool call and ends with a final message
    And both agents write at once, and some of the journal's writing falls behind
    When the workflow's result has arrived and a reader of the store chooses each agent's rows by plain SQL and orders them by their times
    Then the reader gets 2 histories, each from that agent's start to its end, the main agent's included
    And the reader finds the main agent's history holding its 3 tool call rows, and the history of "a1" holding 1 tool call row, the row of its hand-back call where the client hands its report back by one, and its summary row
    And the reader finds every row carrying the time its event happened, its writer, its lane, its run and its content, the main agent's rows naming no subagent as their writer

  @D560
  Scenario: with 3 subagents and 4 agents writing at once, each agent's history rebuilds from the store alone
    Given a main agent that launches a workflow of 3 subagents and makes 3 tool calls of its own while they run
    And every subagent but "a1" makes 2 tool calls and ends with a final message, and "a1" makes 2 tool calls in the same instant and ends with a final message
    And all 4 agents write at once, and some of the journal's writing falls behind
    When the workflow's result has arrived and a reader of the store chooses each agent's rows by plain SQL and orders them by their times
    Then the reader gets 4 histories, each from that agent's start to its end, the main agent's included
    And the reader finds the main agent's history holding its 3 tool call rows, the history of "a1" holding 2 tool call rows and its summary row, and every other subagent's history holding 2 tool call rows and its summary row
    And the reader finds every row carrying the time its event happened, its writer, its lane, its run and its content, the main agent's rows naming no subagent as their writer
    And the reader finds the 2 rows of "a1" in that instant read back in the same order on every read

  @D561
  Scenario: no row of a large workflow is missing its writer or the time its event happened
    Given a workflow of 3 subagents whose rows the journal stored late under load
    And the subagent "a2" made 2 tool calls at 09:14:02 and 09:14:03, which the journal stored at 09:15:30
    When a reader of the store by plain SQL rebuilds the history of the subagent "a2"
    Then the reader finds 2 tool call rows of "a2", each naming "a2" as its writer
    And the reader finds those rows carrying the event times 09:14:02 and 09:14:03, not the stored time 09:15:30

  @D653
  Scenario: a row's event time is the moment the hook received the event, kept apart from the moment it was stored
    Given a subagent "a7" whose tool call event a hook received at 09:14:02 and whose row the journal stored at 09:15:30 under load
    When a reader of the store by plain SQL reads that row
    Then the reader finds the row carrying 09:14:02 as its event time and 09:15:30 as its stored time
