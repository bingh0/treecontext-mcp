Feature: Workflow continuity — a workflow's run and its subagents across what interrupts a session or a store

  A workflow's run outlives many things that end or pause a session. A
  /clear stops no workflow: its subagents keep one lane each and the run
  stays open into the new session. An exit or a kill stops the run with
  its session, and a stop in the client reads as stopped before finishing
  once the client's list no longer names it. A relaunch reopens the same
  run, and a /restart is the same conversation going on. No agent and no
  command line closes a workflow's run; its opener and closer read as a
  name, "not yet known" or "never identified", never "unnamed". An older
  store is settled once at the upgrade. When the journal cannot write, the
  workflow is never held up and every loss is marked; when the store makes
  room, summaries are archived last; when the client changes what it
  sends, the journal says so.

  Rulings D489, D490, D515, D516, D518, D519, D520, D524, D528, D540, D542, D543, D548, D563, D564, D565, D570, D571, D572, D574, D579, D587, D588, D592, D603, D604, D607, D610, D616, D637, D632, D645, D648, D649, D650, D652 of the beta.5 interview, 2026-11-15 to 2026-11-18, and D1730, D1731, D1739 of the beta.6 batches 1 and 2.
  Every Then here reads the store, a hook's emitted context, or a tool's or a command's reply, never a live reply.

  # ---- a /clear while a workflow runs (D489, D490)

  @D489
  Scenario Outline: a workflow of <total> subagents carries on across a /clear as one run with one lane for each subagent
    Given a workflow whose run "r1" has <total> subagents, <finished> finished and <working> still working, launched by the main agent of the session "S1"
    When the developer types /clear, the packet for the new session "S2" is put together, and the <working> subagents still working finish under the session "S2" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds each of the <working> subagents with exactly one lane, registered at its start before the /clear and holding its calls and its stop from after it, in the order their events happened
    And an agent in the session "S2" that reads the run "r1" sees none of the <working> subagents ended at the /clear
    And the packet handed to the session "S2"'s agent names the run "r1" as still open, with <total> subagents, <finished> ended and <working> "not yet ended"
    And a reader of the store by plain SQL finds one run "r1", opened in the session "S1" and closed at the moment the result arrived in the session "S2"
    And a reader of the store by plain SQL finds no second run for that workflow
    And an agent in the session "S2" that reads the run "r1" and its lanes sees the main agent's rows of the session "S1" from before the /clear, each in its own lane

    Examples:
      | total | finished | working |
      | 3     | 0        | 3       |
      | 3     | 1        | 2       |

  @D489
  Scenario: a workflow carried across two /clears keeps one lane for each subagent and its result line arrives in the third session
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working in the session "S1"
    When the developer types /clear twice, starting the session "S2" and then "S3", the 2 subagents still working write nothing in the session "S2" and finish in the session "S3", and the workflow's result arrives in the session "S3"
    Then a reader of the store by plain SQL finds each of "s1", "s2" and "s3" with exactly one lane, registered in the session "S1", "s1" holding its rows from the session "S1" and "s2" and "s3" each holding its rows from the session "S3", in the order their events happened
    And the line the journal puts beside the workflow's result is emitted in the session "S3"

  @D637
  Scenario: at a /clear the session's own registration has its end recorded with the reason "clear"
    Given a session "S1" with its own registration and a workflow's run "r1" still open
    When the developer types /clear and the client's session end event gives the reason "clear"
    Then a reader of the store by plain SQL finds the registration of the session "S1" with an end recorded at the moment of the /clear, with the reason "clear"

  @D637 @D1261 @D1360
  Scenario: at a /clear an Agent-tool subagent still working is left not yet ended and ends in its one lane in the new session
    Given a session "S1" with the subagent "a1" started in the background by the Agent tool, no workflow in the session, and "a1" inside a tool call that has not returned
    When the developer types /clear, and "a1" goes on under the new session's id, returns from its call, hands back its report and stops there
    Then an agent in the new session that listed the lanes with no summary after the /clear and before "a1" stopped saw "a1" "not yet ended"
    And a reader of the store by plain SQL finds "a1" with exactly one registration, made in the session "S1" and holding its calls and its stop from the new session
    And an agent in the new session that lists the lanes with no summary after "a1" stopped no longer finds it there, and a reader of the store by plain SQL finds it stopped by its own stop event, never settled at the /clear
    And a reader of the store by plain SQL finds the one summary row of "a1" holding the report it handed back, and the text of its first stop kept in its lane as its history, not as its summary

  @D1765 @D1360
  Scenario: a /clear between a briefed leg's two stops keeps its report as its summary in its one lane
    Given a reviewer leg that stops with a closing sentence and no hand-back, and the developer types /clear
    When the client sends it back under the new session, and it hands back its report and stops again
    Then a reader of the store by plain SQL finds one registration of the leg, its summary row the report it handed back

  @D490
  Scenario: a /clear does not end the subagents still working, split their lanes, or hide the workflow from the new session
    Given a workflow whose run "r1" has 3 subagents, all still working, with no row yet written in the session "S1"
    When the developer types /clear, the packet for the session "S2" is put together, and the 3 subagents go on writing rows under the session "S2"
    Then a reader of the store by plain SQL finds each of the 3 subagents still working reading "not yet ended" and holding 1 lane with rows from after the /clear
    And the packet handed to the session "S2"'s agent names the run "r1" with 3 subagents "not yet ended"

  # ---- an exit (D519, D520)

  @D519
  Scenario: an exit stops a workflow of 3 subagents with its session, settling each subagent at the session's end
    Given a workflow whose run "r1" has 3 subagents, 1 finished with a final message and 2 still working, each inside a tool call that has not returned, in the session "S1"
    When the developer exits Claude Code, the client's session end event giving the reason "prompt_input_exit" and stopping the workflow with the session, and the next session starts in that checkout
    Then an agent that reads the session "S1" sees it ended at the moment of the exit, with the reason "prompt_input_exit"
    And an agent that reads the run "r1" sees it "stopped with its session" and not as finished
    And a reader of the store by plain SQL finds no line beside a result written for the run "r1"
    And an agent that reads the run "r1" sees 1 subagent "ended with a summary"
    And an agent that reads the run "r1" sees 2 subagents "ended without a stop event", each settled at the moment the session ended
    And a reader of the store by plain SQL finds the lane of each of the 2 subagents holding no tool call row, its one call never having returned, and no summary row
    And the packet handed to the new session's agent says the run "r1" was stopped unfinished, with 1 "ended with a summary" and 2 "ended without a stop event", and how to read it

  @D519
  Scenario: a session ended by a /clear stops no workflow
    Given a workflow whose run "r1" has subagents "s2" and "s3" still working in the session "S1"
    When the developer types /clear and the client's session end event gives the reason "clear"
    Then an agent in the new session that reads the run "r1" sees it open, not "stopped with its session"

  @D519
  Scenario: a headless session ending with the reason "other" after its workflow's result leaves its run finished
    Given a headless session "H1" whose workflow's run "r1" closed when its result arrived
    When the session "H1" ends and the client's session end event gives the reason "other"
    Then an agent that reads the session "H1" sees it ended, with the reason "other"
    And an agent that reads the run "r1" sees it finished, not "stopped with its session"

  @D519 @D607
  Scenario: install wires the client's session-end event and its failure event
    Given a fresh install of 0.1.0-beta.5
    When the hooks install wires are compared with the client's list of hook events
    Then the client's session-end event is wired
    And the client's failure event is wired

  @D519 @D607
  Scenario: the doctor names the session-end and failure events as not wired on an install from before beta.5
    Given an installation made before 0.1.0-beta.5, which wired neither the client's session-end event nor its failure event
    When the developer runs the doctor
    Then the developer running the doctor sees the session-end event named as not wired, with what the journal does not capture because of it: a session's end is not read
    And the developer running the doctor sees the failure event named as not wired, with what the journal does not capture because of it: a failed subagent reads live until its workflow finishes
    And the developer running the doctor sees the command that wires them

  @D520
  Scenario: an exit does not leave the session unmarked, its subagents live for good, or the next session uninformed
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working, in the session "S1"
    When the developer exits Claude Code and the next session starts in that checkout
    Then a reader of the store by plain SQL finds the session "S1" with an end recorded at the moment of the exit
    And an agent that reads the run "r1" afterwards sees "s2" and "s3" each "ended without a stop event"
    And the packet handed to the new session's agent names the run "r1" as stopped unfinished

  # ---- a kill with no end event (D528)

  @D528
  Scenario Outline: a killed session's workflow of <total> subagents is settled when the next session's start notices it gone
    Given a workflow whose run "r1" has <total> subagents, <finished> finished and <working> still working, in the session "S1" whose process is then killed, the client sending no end event
    When the next session "S2" starts in that checkout on the same machine
    Then an agent that reads the session "S1" sees it gone, noticed by the start of the session "S2", at the moment of that start
    And a reader of the store by plain SQL finds no time of death recorded for the session "S1" other than the moment it was noticed
    And an agent that reads the run "r1" sees it "stopped with its session", at the moment the start of the session "S2" noticed it
    And an agent that reads the run "r1" sees <working> subagents "ended without a stop event", each settled at the moment the new session's start noticed the kill
    And an agent that reads the run "r1" sees <finished> subagents "ended with a summary", each with the summary it had
    And the packet handed to the new session's agent says the run "r1" was stopped unfinished, with <finished> "ended with a summary" and <working> "ended without a stop event", and how to read it

    Examples:
      | total | finished | working |
      | 3     | 0        | 3       |
      | 3     | 1        | 2       |

  @D528
  Scenario: a session registered on another machine is left as it is and a reader is told it cannot be checked from here
    Given a store that holds the session "S9", registered on another machine, with the workflow's run "r9" open
    When a session starts in that checkout on this machine
    Then a reader of the store by plain SQL finds the session "S9" and the run "r9" unchanged
    And an agent that reads the session "S9" sees that it cannot be checked from here

  @D528
  Scenario: a session still running in another terminal of the same checkout is left open with its workflow
    Given a session "S1" still running in another terminal of the checkout, whose workflow's run "r1" has "s2" and "s3" "not yet ended"
    When the session "S2" starts in that checkout on the same machine
    Then an agent that reads the session "S1" sees it live, not gone
    And an agent that reads the run "r1" sees it open, with "s2" and "s3" each "not yet ended" as before, none settled

  @D648
  Scenario: sessions from before beta.5 with no end recorded are left as they are at the first beta.5 session start
    Given a store written before 0.1.0-beta.5 holding 40 sessions with no end recorded
    When 0.1.0-beta.5 first starts a session on that store
    Then an agent that reads each of the 40 sessions sees it as having no end recorded, from before 0.1.0-beta.5
    And a reader of the store by plain SQL finds 0 of the 40 sessions recorded as noticed gone at that start

  # ---- where a session with no client process on record was registered (D1730, D1731, D1739; D1719, item 5 of D1712)

  @D1730
  Scenario Outline: a session registered with no client process on record is read with where it was registered
    Given a session "S5" started in <place>, registered with no client process on record
    Then an agent that reads the session "S5" sees it registered <words>, in the words a session's start uses, and no path

    Examples:
      | place                   | words                                         |
      | the worktree "wt1"      | in the worktree "wt1" on the branch "wt1-br"  |
      | the main checkout       | in the main checkout on the branch "trunk"    |
      | the main checkout on a detached HEAD | in the main checkout             |

  @D1739
  Scenario Outline: a session found <state> is read with where it was registered, in the same words
    Given a session "S5" started in the worktree "wt1", whose client process <how>
    Then an agent that reads the session "S5" sees it <state> and registered in the worktree "wt1" on the branch "wt1-br", in the words a session's start uses, and no path

    Examples:
      | state | how                                             |
      | live  | runs                                            |
      | gone  | was killed and was found gone by the next start |
      | ended | sent its end event                              |

  @D1731
  Scenario: a session from before beta.5 whose registration holds no worktree, branch or checkout is read as holding none
    Given a store written before 0.1.0-beta.5 holding 40 sessions with no end recorded
    When 0.1.0-beta.5 first starts a session on that store
    Then an agent that reads each of the 40 sessions is told that the registry holds no worktree, branch or checkout for it, and is told no place

  # ---- a session asked for by the first characters of its id (D1750, amending D1712 item 1)

  @D1750 @D1712
  Scenario: a Codex CLI session asked for by the first characters it shares with others is listed, never guessed
    Given three Codex CLI sessions started within one minute, as recorded
    When an agent reads the session by its first eight characters
    Then the reply lists the three sessions with when each started, and reads none of them
    And with the first thirteen characters of one, the agent reads that session
    # Recorded, Codex CLI 0.167.0, 2026-11-09 (tests/fixtures/codex-hooks):
    # three sessions share "01a1c284"; Codex ids start with the time.

  @D649
  Scenario Outline: a session that ends with the reason <reason> while its workflow's run is open leaves the run open
    Given a session "S1" whose workflow's run "r1" is open, with the subagent "s2" "not yet ended"
    When the session "S1" ends and the client's session end event gives the reason <reason>
    Then an agent that reads the session "S1" sees it ended, with the reason <reason>
    And an agent that reads the run "r1" sees it open, with "s2" "not yet ended"

    Examples:
      | reason   |
      | "resume" |
      | "logout" |

  @D650
  Scenario: a compaction while a workflow runs leaves the run's lanes and counts as they were
    Given a workflow whose run "r1" has 3 subagents, 1 ended and 2 not yet ended, each with a lane
    When the conversation is compacted and the compaction ends, the client's summarizer making its report
    Then an agent that reads the run "r1" sees the same 3 lanes and the counts 1 ended and 2 "not yet ended" as before the compaction
    And a reader of the store by plain SQL finds the summarizer's report marked as the client's side call, the compaction's summary as one entry of the client's own, and neither among the 3 subagents of "r1"

  @D652 @D1481
  Scenario: an imported workflow run that was open when exported is left out of the lists of runs still open, and nothing here closes it
    Given a workflow's run "r1" that was open, with "s2" "not yet ended", when it was exported from another store
    And this store's own workflow run "r2" still open
    When it is imported into this store and the next session starts and the developer runs the doctor
    And an external harness asks through the library to close the run "r1"
    Then the packet handed to the new session's agent names "r2" and not "r1" among the runs still open
    And the developer running the doctor sees "r2" and not "r1" among the runs still open
    And an external harness receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends
    And a reader of the store by plain SQL finds no close of the run "r1" written in this store, and no launch of it

  @D652 @D1482 @D1525
  Scenario: an imported workflow run that was open when exported reads as in progress when exported, with the count the exporter held, and its subagents still working have no summary
    Given a workflow's run "r1" that was open, with "s2" "not yet ended", when it was exported from another store
    When it is imported into this store
    Then an agent that reads the run "r1" sees that it was in progress when exported, marked as imported and as the exporter's account
    And an agent that reads the run "r1" sees the count of its subagents as the exporter held it, with "s2" among those "not yet ended"
    And an agent that reads the run "r1" sees that "s2" has no summary

  # ---- a stop in the client (D610 as amended by D615)

  @D610
  Scenario: a workflow stopped by the developer reads as stopped before finishing at the moment the journal noticed
    Given a workflow whose run "r1" has 3 subagents, all 3 not yet ended, running in the session that launched it
    And the developer stops the workflow before it finishes
    When the client's next list of what runs in the background no longer names that workflow and no result has arrived for it
    Then an agent that reads the run "r1" sees it "stopped before finishing", at the moment the journal noticed that list
    And a reader of the store by plain SQL finds no time recorded for the stop other than that moment
    And an agent that reads the run "r1" sees "s1", "s2" and "s3" "ended without a stop event", each settled at the moment the journal noticed that list

  @D610
  Scenario: a workflow stopped by the main agent reads as stopped before finishing at the moment the journal noticed
    Given a workflow whose run "r1" has 3 subagents, "s1" ended and "s2" and "s3" not yet ended, running in the session that launched it
    And the main agent stops the workflow before it finishes
    When the client's next list of what runs in the background no longer names that workflow and no result has arrived for it
    Then an agent that reads the run "r1" sees it "stopped before finishing", at the moment the journal noticed that list
    And a reader of the store by plain SQL finds no time recorded for the stop other than that moment
    And an agent that reads the run "r1" sees "s2" and "s3" "ended without a stop event", each settled at the moment the journal noticed that list

  @D610
  Scenario Outline: a workflow launched before a /clear that <event> reads <reads> when the new session's list <list>
    Given a workflow whose run "r1" was launched in the session "S1" and is still running after a /clear started the session "S2"
    And the workflow <event>
    When the client's next list in the session "S2" <list>
    Then an agent that reads the run "r1" sees it <reads>

    Examples:
      | event                                                   | list                                                                  | reads                                                                        |
      | goes on running                                         | still names that workflow                                             | open, not "stopped before finishing"                                         |
      | is stopped in the session "S2" before it finishes       | no longer names that workflow and no result has arrived for it       | "stopped before finishing", at the moment the journal noticed that list      |

  @D632
  Scenario: of two workflows of the same name, only the one whose task id the client's list drops reads stopped before finishing
    Given two workflows named "audit-sweep" running in one session, the run "r1" under the task id "t1" and the run "r2" under the task id "t2"
    And the workflow under the task id "t1" is stopped before it finishes
    When the client's next list of what runs in the background carries the task id "t2" and not "t1", and no result has arrived for either
    Then an agent that reads the run "r1" sees it "stopped before finishing"
    And an agent that reads the run "r2" sees it open, not "stopped before finishing"

  @D610 @D632
  Scenario: a relaunched run that the client's list names under its new task id stays open
    Given a workflow whose run "r1" was stopped and relaunched, the relaunch running under the new task id "t2"
    When the client's next list of what runs in the background names the workflow under the task id "t2" and no result has arrived for it
    Then an agent that reads the run "r1" sees it open, not "stopped before finishing"

  # ---- a relaunch (D524, D616)

  @D524
  Scenario: a relaunch with 2 replayed and 1 run again reads as one run launched twice
    Given a workflow whose run "r1" of 3 subagents was stopped with 2 finished, each with a lane and a summary, and 1 unfinished
    And the workflow is relaunched, the client replaying the 2 from their saved results with no event for them, and the 1 running and ending with a final message
    When the relaunched workflow's result arrives
    Then a reader of the store by plain SQL finds one run "r1", reopened at the relaunch and closed again when the result arrived
    And an agent that reads the run "r1" sees it launched twice, with the moment of each launch
    And a reader of the store by plain SQL finds one lane and one summary each for the 2 replayed subagents, the same rows as before the relaunch
    And a reader of the store by plain SQL finds each of the 1 subagents that ran again as a new subagent with a lane of its own
    And the line the journal puts beside the workflow's result says 2 subagents were replayed from saved results and 1 ran

  @D524 @D1371
  Scenario: a relaunch with 0 replayed reads as launched three times
    Given a workflow whose run "r1" of 3 subagents was stopped with 3 unfinished, relaunched with none of the 3 replayed, and stopped again
    And the workflow is relaunched a second time, the client again replaying none of the 3 from saved results, and the 3 running and ending with a final message
    When the relaunched workflow's result arrives
    Then a reader of the store by plain SQL finds one run "r1", reopened at each relaunch and closed again when the result arrived
    And an agent that reads the run "r1" sees it launched three times, with the moment of each launch
    And a reader of the store by plain SQL finds each of the 3 subagents that ran the last time as a new subagent with a lane of its own
    And the line the journal puts beside the workflow's result says the run was launched 3 times, with 0 subagents replayed from saved results and 3 ran

  @D524
  Scenario: a relaunch of a finished run with all 3 replayed reads as one run launched twice
    Given a workflow whose run "r1" of 3 subagents finished with all 3 ended with a summary, and is relaunched
    And the client replays the 3 from their saved results with no event for them
    When the relaunched workflow's result arrives
    Then a reader of the store by plain SQL finds one run "r1", reopened at the relaunch and closed again when the result arrived
    And an agent that reads the run "r1" sees it launched twice, with the moment of each launch
    And a reader of the store by plain SQL finds one lane and one summary each for the 3 replayed subagents, the same rows as before the relaunch
    And the line the journal puts beside the workflow's result says 3 subagents were replayed from saved results and 0 ran

  @D616 @D524
  Scenario Outline: a relaunch before any list without it settles the earlier launch's <working> unfinished subagents at the relaunch
    Given a workflow whose run "r1" of <total> subagents was stopped with <finished> finished, each with a summary, and <working> in the middle of their work
    And no list of what runs in the background has been seen without that workflow
    When the relaunch arrives, naming the run "r1", and the client starts the <working> interrupted pieces of work again and replays the <finished> from their saved results
    Then a reader of the store by plain SQL finds the run "r1" reopened, and no second run
    And an agent that reads the run "r1" sees the <working> subagents of the earlier launch "ended without a stop event", each settled at the moment of the relaunch
    And a reader of the store by plain SQL finds each of the <working> pieces of work started again as a new subagent with a lane of its own, apart from the lanes of the earlier launch
    And a reader of the store by plain SQL finds one lane and one summary for each of the <finished> replayed subagents, the same rows as before the relaunch

    Examples:
      | total | finished | working |
      | 3     | 0        | 3       |
      | 3     | 1        | 2       |

  # ---- a /restart (D603, D604)

  @D603 @D1260 @D1560
  Scenario: a /restart that reports the same session id afterwards is the same conversation going on
    Given a Claude Code session "S1" with history in the journal, no work running in the background, an update of the client installed, and its last captured events staged and not yet in the store
    When the developer runs /restart and the client restarts and resumes the session, reporting the same session id
    Then the context the session-start hook emits after the restart carries no re-orientation packet
    And a reader of the store by plain SQL finds nothing of the session "S1"'s thread recorded as ended at the restart
    And an agent that reads the session's history sees the rows from before and after the restart as one thread, under the session "S1"
    And a reader of the store by plain SQL finds every event captured before the restart in the store before any event of the resumed session

  @D604 @D1260 @D1560
  Scenario: a /restart is not read as an unrelated conversation
    Given a Claude Code session "S1" with history in the journal, a chapter summary and a bookmark, and no work running in the background
    When the developer runs /restart to apply an update of the client and the client resumes the session under the same session id "S1"
    Then the context the session-start hook emits after the restart carries 0 chapter summaries, 0 bookmarks and 0 recent developer turns
    And a reader of the store by plain SQL finds the rows from before and after the restart under the session "S1"

  # ---- who may not close a workflow's run (D542, D543)

  @D542
  Scenario Outline: <asker> asking through the tools to close a running workflow's run is refused and nothing changes
    Given a workflow whose run "r1" is still running and open
    When <asker> asks through the tools to close the run "r1"
    Then the agent that asked for the close receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends
    And a reader of the store by plain SQL finds the run "r1" open and its rows unchanged

    Examples:
      | asker                            |
      | the main agent                   |
      | the workflow's own subagent "s2" |

  @D542
  Scenario Outline: <run> is still closed by hand through the tools
    Given <run>
    When <closer> asks through the tools to close <name>
    Then a reader of the store by plain SQL finds <name> closed by <closer>

    Examples:
      | run                                                                                                   | closer         | name                   |
      | a run "r5" that an agent opened itself, with no workflow                                              | an agent       | the run "r5"           |
      | a run "r6" that a harness opened itself, with no workflow                                             | a harness      | the run "r6"           |
      | the run "login-rework" a brief names, with a workflow subagent "s2" working under that brief          | the main agent | the run "login-rework" |

  @D543
  Scenario Outline: <asker> asking <door> to close a workflow's run is refused with the same reply
    Given a workflow whose run "r1" is open
    When <asker> asks <door> to close the run "r1"
    Then <asker> receives a refusal saying that a workflow's run is never closed by hand, and ends when the workflow finishes, when it is stopped, or when its session ends
    And a reader of the store by plain SQL finds the run "r1" open

    Examples:
      | asker               | door                |
      | an external harness | through the library |
      | an agent            | through the tools   |

  @D543
  Scenario: a workflow's run whose result never arrives stays open, reading when the journal last heard from it
    Given a workflow whose run "r1" has subagents "s2" and "s3" not yet ended, last heard from at 10:00, in a session that stays alive, and the client's list still names its workflow
    When an agent reads the run "r1" at 16:00 with no result arrived
    Then the agent sees the run "r1" open, last heard from at 10:00, with "s2" and "s3" each "not yet ended"

  @D543
  Scenario: a workflow's run whose result never arrives reads stopped before finishing once the client no longer lists its workflow
    Given a workflow whose run "r1" has the subagent "s2" "not yet ended" and its result never arrives, in a session that stays alive
    When the client's next list of what runs in the background no longer names that workflow
    Then an agent that reads the run "r1" sees it "stopped before finishing" and "s2" "ended without a stop event"

  @D543
  Scenario Outline: a workflow's run left open is settled when its session <ending>
    Given a workflow whose run "r1" has the subagent "s2" "not yet ended" and its result never arrives
    When its session <ending>
    Then an agent that reads the run "r1" sees it "stopped with its session" and "s2" "ended without a stop event"

    Examples:
      | ending                                      |
      | ends by an exit                             |
      | is noticed gone at the next session's start |

  # ---- opener and closer wording (D515, D516, D540)

  @D515
  Scenario: a run's opener and closer read "not yet known" until the journal learns which session it was
    Given a session the journal cannot yet identify, whose agent opens the run "r1" and later closes it
    When an agent reads the run "r1" before the journal learns which session it was, and again after the journal learns that the session was "S1"
    Then the agent's first read sees the opener and the closer of "r1" each as "not yet known"
    And the agent's second read sees the agent of the session "S1" named as the one that opened it and the one that closed it

  @D516
  Scenario: a run opened in a session not yet identified is never recorded as "unnamed"
    Given a session the journal cannot yet identify, whose agent opens the run "r1" and later closes it
    When the journal learns that the session was "S1"
    Then a reader of the store by plain SQL finds the opener and the closer of "r1" each recorded as the agent of the session "S1"
    And a reader of the store by plain SQL finds 0 runs whose opener or closer reads "unnamed"

  @D540 @D1580
  Scenario: a run whose session ends without being identified reads "never identified", with why
    Given a run "r1" whose opener reads "not yet known", in a session the journal has not identified
    When that session ends without ever having been identified
    Then an agent that reads the run "r1" sees its opener as "never identified", with the reason that the session ended unidentified
    And a reader of the store by plain SQL finds no agent's name recorded as the opener of "r1"

  @D540 @D1462
  Scenario: a run "never identified" stays never identified when an imported store claims who opened it
    Given a run "r1" whose opener reads "never identified"
    When a store imported from the machine that ran the session claims that the agent of the session "S7" opened it
    Then an agent that reads the run "r1" sees its opener as "never identified", with the reason that the session ended unidentified
    And a reader of the store by plain SQL finds the opening of "r1" this store wrote unchanged, and the imported opening of "r1" beside it naming the session "S7" only as the file's claim

  @D540
  Scenario Outline: a run in the state <state> has its opener or closer read <wording>
    Given a run "r1" whose closer is in the state <state>
    When an agent reads the run "r1"
    Then the agent sees the closer of "r1" read <wording>

    Examples:
      | state                                                   | wording                                                  |
      | closed by the agent of the session "S1"                 | as the agent of the session "S1"                         |
      | closed by the workflow finishing                        | as closed by the workflow finishing, with no agent named |
      | closed in a session that can still be identified        | "not yet known"                                          |
      | closed in a session that ended without being identified | "never identified"                                       |

  @D540
  Scenario Outline: a workflow's run closed with no agent named reads <ending> after <event>
    Given a workflow's run "r1" launched by the main agent of the session "S1", with the subagent "s2" not yet ended
    When <event>
    Then an agent that reads the run "r1" sees it <ending>, with no agent named as its closer

    Examples:
      | event                                                                 | ending                     |
      | its result arrives                                                    | finished                   |
      | the developer exits Claude Code, stopping it with the session        | "stopped with its session" |
      | the session "S1" is killed and the next session's start notices it   | "stopped with its session" |
      | the client's list of what runs in the background no longer names it   | "stopped before finishing" |

  @D540
  Scenario: a workflow's run that has ended is open again when it is relaunched
    Given a workflow's run "r1" that reads "stopped before finishing"
    When the workflow is relaunched, naming the run "r1"
    Then an agent that reads the run "r1" sees it open again

  # ---- the upgrade pass over an older store (D518 as amended by D541, D548)

  @D518
  Scenario Outline: of <runs> "unnamed" runs, <named> are named from the records once and <unsettled> read "never identified"
    Given a store written before 0.1.0-beta.5 holding <runs> runs whose opener or closer is recorded as "unnamed", the journal's own records showing who it was for <named> of them and not for <unsettled>
    When 0.1.0-beta.5 opens that store for the first time, and later a second time
    Then a reader of the store by plain SQL finds <named> of those runs naming the opener or closer the records show
    And a reader of the store by plain SQL finds <unsettled> of those runs reading "never identified", with no name given to them
    And a reader of the store by plain SQL finds no run whose opener or closer reads "unnamed"
    And the output of the first open says that <named> runs were named and <unsettled> were not
    And the output of the second open carries no line about runs named or not named
    And a reader of the store by plain SQL finds the same <named> names and the same <unsettled> runs "never identified" after the second open as after the first

    Examples:
      | runs | named | unsettled |
      | 1    | 1     | 0         |
      | 1    | 0     | 1         |
      | 7    | 5     | 2         |

  @D518
  Scenario: the doctor counts the runs read "never identified" and those written before beta.5
    Given a store whose upgrade pass left 2 runs written before 0.1.0-beta.5 "never identified", and which holds 1 run written since that reads "never identified"
    When the developer runs the doctor
    Then the developer running the doctor sees 3 runs read "never identified", 2 of them written before 0.1.0-beta.5

  @D548
  Scenario Outline: the first session after the upgrade waits for the pass over <runs> runs, behind a backup, and <told>
    Given a store written before 0.1.0-beta.5 holding <runs> runs whose opener or closer is recorded as "unnamed", the records showing who it was for <named> of them and not for <unsettled>
    When 0.1.0-beta.5 opens that store and the first session after the upgrade starts
    Then a reader of the store by plain SQL at the moment the session-start hook returns finds no run reading "unnamed"
    And the context the session-start hook emits for that session <told>
    And a reader of the backup lying beside the store by plain SQL finds the <runs> runs still reading "unnamed", as before the pass

    Examples:
      | runs | named | unsettled | told                                                          |
      | 1    | 0     | 1         | says 0 were named and 1 read "never identified"               |
      | 7    | 5     | 2         | says 5 were named and 2 read "never identified"               |

  @D548
  Scenario: a store with no "unnamed" runs opens with no wait and no line about them
    Given a store written before 0.1.0-beta.5 holding 0 runs whose opener or closer is recorded as "unnamed"
    When 0.1.0-beta.5 opens that store and the first session after the upgrade starts
    Then the output of the first open carries no line about runs named or "never identified"
    And the context the session-start hook emits for that session carries no line about runs named or "never identified"
    And the session-start hook returns with no upgrade pass over runs having run before it

  # ---- a workflow across install --force while the older server holds the store (D706)

  @D706
  Scenario: a workflow that runs while an older server still holds the store after install --force is journaled as if there had been no upgrade
    Given a store at the schema of 0.1.0-beta.4, still held by its 0.1.0-beta.4 server, and this build's hooks installed over it by treecontext install --force
    And the recorded session in which the main agent launches a workflow of 3 subagents that each make 2 tool calls and end with a final message, and the workflow's result arrives
    When that session's hook events arrive while the older server still holds the store, and then this build's server opens the store, migrates it and drains it
    Then a reader of the store by plain SQL finds the same run, the same 3 lanes with their outcomes and summaries, and the same tool call rows as a store at this build's schema from the start holds for the same session
    And a reader of the store by plain SQL finds no capture-gap row
    And the context the session-start hook emits for the next session to start says in one line how many events waited and were replayed

  @D1864
  Scenario Outline: the first start after an upgrade says that an older treecontext serves the store only while one does
    Given a store at the schema of 0.1.0-beta.5, <held>, and this build's hooks installed over it
    When the first session after the upgrade starts, its start hook running before this build's server opens the store
    Then the words the start hook shows the developer <say>

    Examples:
      | held                                  | say                                                                                           |
      | held by no server                     | say nothing of waiting events, of an older treecontext or of restarting sessions              |
      | once held by a server that has quit   | say nothing of waiting events, of an older treecontext or of restarting sessions              |
      | still held by its 0.1.0-beta.5 server | say that an older treecontext serves the store and ask the developer to restart every session |

  @D1865
  Scenario: an older server whose drain goes on running takes in none of the events that wait for this build, and this build's server replays them
    Given a store at the schema of 0.1.0-beta.5, still held by its server whose drain goes on running, and this build's hooks installed over it by treecontext install --force
    And the recorded session in which the main agent launches a workflow of 3 subagents that each make 2 tool calls and end with a final message, and the workflow's result arrives
    When that session's hook events arrive while the older server's drain runs, and then this build's server opens the store, migrates it and drains it
    Then every event that waited was still waiting beside the store when the older server ended, and was replayed once, in the order it arrived
    And a reader of the store by plain SQL finds the same run, the same 3 lanes with their outcomes and summaries, and the same tool call rows as a store at this build's schema from the start holds for the same session
    And a reader of the store by plain SQL finds no capture-gap row

  # ---- the journal unable to write (D563, D564, D565, D587, D588)

  @D563 @D1463
  Scenario: a journal that is behind has the subagents' summaries in the store when the result line is put together and drops no captured tool call
    Given a journal behind while a workflow of 3 subagents runs, their 3 summaries written as each subagent stops and their 6 captured tool calls waiting to be written, with room on the disk
    When the workflow's result arrives and the line beside it is put together, and later the journal has written what was waiting
    Then a reader of the store by plain SQL at the moment the line is put together finds the 3 summaries in the store, whether or not the 6 captured tool calls are in it yet
    And a reader of the store by plain SQL afterwards finds all 6 captured tool calls

  @D564
  Scenario: a workflow of 1 subagent rides out 1 minute in which the journal saves nothing
    Given a workflow of 1 subagent that starts and runs while for 1 minute the journal can save nothing, its store locked
    When the subagent stops during the outage with no summary or checkpoint written, the store can be written again with 0 of the held events lost, and later the workflow's result arrives
    Then the subagent-stop hook's output does not block the stop of the 1 subagent
    And the context the 1 subagent-start hook emits holds its own start line and no line saying the store cannot be written
    And a reader of the store by plain SQL finds every event of the outage held outside the store and not lost written, each with the time its event happened
    And a reader of the store by plain SQL at the moment the line beside the result is put together finds the subagent's summary taken from its final message in the store
    And the line the journal puts beside the workflow's result says the journal was down for 1 minute and that 0 events were lost

  @D564
  Scenario: whatever was lost during the outage is marked as a gap in the lane it belongs to, with its span
    Given a workflow whose subagent "s2" lost its events from 10:02 to 10:07 while the journal could save nothing
    When the store can be written again
    Then a reader of the store by plain SQL finds a gap in the lane of "s2" covering 10:02 to 10:07

  @D565
  Scenario: an outage during a workflow neither hides its loss nor sends a subagent back
    Given a workflow whose subagent "s2" lost its events from 10:02 to 10:07 while the journal could save nothing, and stopped without a checkpoint during the outage
    When the subagent-stop hook runs for "s2" and later the store can be written again
    Then the subagent-stop hook's output for "s2" allows the stop at its first attempt
    And a reader of the store by plain SQL finds 1 gap marker in the lane of "s2", spanning 10:02 to 10:07

  @D587
  Scenario Outline: an agent writing a <kind> while the store cannot be written is told it was not stored and why
    Given a store that cannot be written, being locked
    When an agent writes the <kind> "state: login wired" through the tools, and writes it again once the store can be written
    Then the agent that wrote the <kind> receives a reply to the first write saying the entry was not stored, because the store is locked
    And the agent that wrote the <kind> receives no reply to the first write saying the entry was stored
    And a reader of the store by plain SQL finds the <kind> "state: login wired" exactly once, at the moment of the second write

    Examples:
      | kind            |
      | note            |
      | bookmark        |
      | chapter summary |
      | checkpoint      |

  @D588
  Scenario Outline: a result that arrives while the journal is unavailable is recorded late and the next session is told its record <outcome>
    Given a workflow whose run "r1" is running while the journal can save nothing, and still cannot when the workflow's result arrives at 11:00
    When the result arrives, the store can be written again later with <lost> of the held events lost, and later the next session starts
    Then the line the journal puts beside the workflow's result says the journal is unavailable and carries no counts
    And a reader of the store by plain SQL finds the held events of "r1" written and the run "r1" closed at 11:00
    And the packet handed to the new session's agent says the record of the run "r1" <outcome>

    Examples:
      | lost | outcome                                |
      | 0    | was completed late                     |
      | 12   | was completed late with 12 events lost |

  # ---- the store making room (D579, D592)

  @D579
  Scenario: a finished run of 1 subagent has its captured tool calls archived before its summary
    Given a store over its size budget holding a finished workflow run "r1" of 1 subagent, its summary and its captured tool calls
    When the store makes room
    Then a reader of the store by plain SQL finds the captured tool calls of "r1" archived while its 1 summary is still in the store
    And a reader of the archive file finds every archived row of "r1", and a tombstone in the store says where it went

  @D645
  Scenario: a workflow of 1 subagent has its captured tool calls archived before any older session is moved out
    Given a store near the number of entries it keeps, holding 20 older sessions each with chapter summaries and bookmarks
    And a workflow's run "r1" whose 1 subagent captures more tool calls than the store has room for
    When the store makes room
    Then a reader of the store by plain SQL finds the captured tool calls of "r1" moved to the archive and all 20 older sessions still in the store
    And a reader of the store by plain SQL finds every chapter summary and bookmark of the 20 older sessions
    And an agent that reads the run "r1" sees what was archived and where

  @D592
  Scenario: a read of a run partly archived says which part and where the archive is
    Given a workflow's run "r1" whose captured tool calls were moved to the archive "archive/workflow-run-r1.json" to make room
    When an agent reads the run "r1"
    Then the agent sees that the captured tool calls of "r1" are archived, in "archive/workflow-run-r1.json"

  # ---- the client changing what it sends (D570 as amended by D585, D571, D572)

  # Each row replays the recording workflow-3-subagents-2-calls (Claude Code
  # 2.1.328, whose version it is) with the ONE field or event its sign names
  # taken out at test time, nothing added and no value changed (D1301, the
  # narrow rule; recordedSessionWithout in tests/journal/standins.ts): row 1
  # takes out the subagent start and stop events, row 2 the run id (runId) of
  # the launch's result, row 3 the type (agent_type) of the default subagents'
  # events. Row 3 can only show a type taken out, not one renamed; a renamed
  # type takes another path in the code and is left to a unit test. The
  # control is the scenario "the doctor adds nothing else for workflows"
  # below, which replays the same recording whole and gets no finding.
  @D570
  Scenario Outline: when <sign>, the doctor and the status say the assumption looks broken, from the moment the journal first saw it
    Given a client release, version "2.1.328", stops doing one of the things the journal rests on
    When <sign>
    And the developer runs the doctor and reads the status
    Then the developer running the doctor sees that the assumption that <assumption> looks broken, since the moment the journal first saw it, on client version "2.1.328"
    And the developer reading the status sees that the assumption that <assumption> looks broken, since the moment the journal first saw it, on client version "2.1.328"

    Examples:
      | sign                                                                   | assumption                                                         |
      | a workflow's result carrying the replies of 3 subagents arrives with no subagent start or stop event | the client sends the subagent start and stop events for a workflow |
      | a launch's result carries no run id                                    | the launch's result carries the run's id                           |
      | no default subagent of a workflow reports the type "workflow-subagent" | a default subagent reports the type "workflow-subagent"            |

  # The finding is made from the recording workflow-3-subagents-2-calls with
  # the run id (runId) of its launch's result taken out, as the first scenario
  # of D570 does (D1301).
  @D570
  Scenario: a new finding rides once in the next session's packet, even when other sections give way
    Given a new finding that a launch's result carries no run id, a finding no packet has carried yet, and 40 briefs in effect, enough to put the packet over its size limit
    When the next session starts, and later another session starts with no new finding
    Then the packet handed to the new session's agent carries one line saying the assumption that the launch's result carries the run's id looks broken and that the doctor has the detail
    And the packet handed to the new session's agent carries the briefs section given way to one count line, and the finding's line remains
    And the packet handed to the later session's agent carries no line about that finding

  @D570
  Scenario: the journal goes on recording what it still receives after a finding
    Given the journal has noticed a workflow's result with no subagent start or stop event
    When the next workflow's result arrives with its launch and result rows
    Then a reader of the store by plain SQL finds that workflow's run with its launch and result recorded

  @D570
  Scenario: a finding clears once its signal is seen working again, and the doctor says when it was last seen broken and when it was seen working
    Given a finding that a launch's result carries no run id, last seen broken at 10:00
    When a later launch's result carries its run id at 10:05, and the developer runs the doctor
    Then the developer running the doctor sees that the assumption that the launch's result carries the run's id looked broken, last seen broken at 10:00, and was seen working again at 10:05, with no warning for it

  @D570
  Scenario: a finding seen broken and working at the same moment does not clear
    Given a finding that a launch's result carries no run id, last seen broken at 10:00
    When a launch's result carrying its run id is seen at 10:00 too, and the developer runs the doctor
    Then the developer running the doctor sees that the assumption that the launch's result carries the run's id looks broken

  @D570
  Scenario: the sign that a message held more than one task notification never clears
    Given a finding that a message appeared to hold more than one task notification
    When later messages each hold one notification, and the developer runs the doctor
    Then the developer running the doctor still sees that a message appears to hold more than one task notification, since the moment the journal first saw it

  @D571
  Scenario: a client release that stops sending subagent events for workflows does not go unseen by the developer
    Given a client release that stops sending the subagent start and stop events for a workflow's subagents
    When a workflow's result carrying the replies of 3 subagents arrives with no subagent start or stop event and the developer runs the doctor
    Then the developer running the doctor sees a workflow section carrying the finding that the client sent no subagent start or stop events for the run

  @D572
  Scenario Outline: enrichment that can no longer be read, <enrichment>, reads <reads>
    Given a client release after which <enrichment> can no longer be read
    When an agent reads the run "r1" holding the subagent "s2"
    Then the agent sees <enrichment> read <reads>

    Examples:
      | enrichment                                         | reads           |
      | the label of the subagent "s2"                     | "label unknown" |
      | the client's own status word for the run           | as unknown      |
      | the prompt of the subagent "s2"                    | as unknown      |
      | which subagents the inner workflow of "s2" started | as unknown      |

  # ---- the doctor's section on workflow runs (D574)

  # The finding is made from the recording workflow-3-subagents-2-calls with
  # the run id (runId) of its launch's result taken out (D1301); "r1", "r2"
  # and "r3" name the runs of the recordings the store holds.
  @D574
  Scenario: the doctor's workflow section lists the runs open, stopped unfinished and with a gap, and the findings of the check
    Given a store holding the open run "r1", the run "r2" stopped with its session, the run "r3" with a gap in a lane, and a finding that a launch's result carries no run id
    When the developer runs the doctor
    Then the developer running the doctor sees one section on workflow runs naming "r1" as open, "r2" as stopped unfinished, "r3" as having a gap, and the finding about the run id

  @D574
  Scenario: the doctor adds nothing else for workflows
    Given a store holding only the finished run "r4" with no gap and no finding
    When the developer runs the doctor
    Then the developer running the doctor sees one section on workflow runs, naming no run, and no other section about workflows
