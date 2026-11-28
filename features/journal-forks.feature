Feature: Forks — a session the client starts as a fork of another, linked by evidence

  The client starts a session with the source "fork" in four ways: /branch,
  /fork, --fork-session, and "Move to background and exit". A fork is a new
  session that records where it came from once something shows it: for a
  /branch, the prompt id its start shares with the original's end given the
  reason "resume"; for a copy, its transcript naming the session it was
  copied from; or its first event naming a subagent or a task of another
  session. At a /branch the original has ended in the same conversation,
  and everything it had open is followed into the branch at its start.
  Into every other fork only what the fork's own events name is followed,
  and a copy linked by its transcript takes nothing. A task a copy's list
  names is evidence of its origin only, and a copy's list never judges the
  original's launches. A /clear in a branch continues through it to the
  original; a copy is never placed in the original's line. A fork is never
  linked by a guess. Its agent has the conversation already, so it is told
  one line about where it came from and not handed a re-orientation packet.

  Ruled by the visionary: D860, D862, D878 (D861 the boundary), and as he
  accepted them D864, D866, D868, D872. Decided by the interviewer under his
  delegation (D878): D885 to D895, D898, restating D863, D865, D867, D869,
  D870 and D871. On the fence: D874, D875, D896, D897, D899.
  Every Then here reads the store, a hook's emitted context, or a tool's or
  a command's reply, never a live reply.
  The recordings named are tests/fixtures/claude-code-hooks/2.1.330/. The
  recordings rec5d, rec5e and rec5f are being made; a scenario that waits
  for one says so.
  Replay modes named in the comments: "per-session client", each session's
  hooks run under a client stand-in process of its own, the hooks of one
  session sharing it (new stand-in work, part of this unit); "client ended
  by the test", the lingering client stand-in, which the test ends to make
  a kill; "old install", the replay leaves out the fork's start, as a hook
  block with no entry for the source "fork" would; "test-made", notes,
  searches or tool calls the test makes as the named agent, no recording
  holding them.

  # ---- /branch: the original ends and everything it had open is followed into the branch (D860, D885, D863 as D886, D864)

  # Rests on terminal-branch-with-subagents-running (SessionEnd "resume" at
  # line 19, SessionStart "fork" at 20 with the same prompt id, the two slow
  # subagents' calls and stops at 25 to 30, the notification at 31).
  # Replay: per-session client, the original and the branch under one stand-in.
  @D860 @D885 @D863
  Scenario: a /branch while two subagents work carries the run into the branch, and its result closes the one run there
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, launched by the main agent of the session "S1"
    When the developer types /branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork" and the same prompt id, and "s2" and "s3" return from their calls and stop under the session "S2" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch, known by the prompt id its start shares with the end of "S1" given the reason "resume", and by the same client process where that can be told
    And a reader of the store by plain SQL finds each of "s2" and "s3" with exactly one lane, the one registered in the session "S1", holding its returned call and its stop from the session "S2"
    And an agent that reads the run "r1" sees it finished, launched in the session "S1" and carried into the session "S2" by a branch, with 3 subagents "ended with a summary"
    And a reader of the store by plain SQL finds one run "r1" and no second run for that workflow
    And the line the journal puts beside the workflow's result is emitted in the session "S2", with the counts of the run "r1"

  # Rests on terminal-branch-with-subagents-running. Replay: per-session
  # client, client ended by the test after the branch's exit (line 40), then
  # a later session's start in that checkout.
  @D863
  Scenario: after a /branch the original reads as ended with the client's word and branched, never as gone or stopped
    Given a workflow whose run "r1" has "s2" and "s3" "not yet ended" in the session "S1"
    When the developer types /branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork", and later the session "S2" ends by an exit after the workflow's result arrived
    Then an agent that reads the session "S1" sees it ended at the /branch, with the reason "resume", and branched to the session "S2"
    And an agent that reads the run "r1" sees it finished, not "stopped with its session"
    And after the client's process has exited, a session started later in that checkout finds nothing of the session "S1" or of the run "r1" to settle, and a reader of the store by plain SQL finds no moment recorded at which "S1" was noticed gone

  # Rests on terminal-branch-with-subagents-running, read at the branch's
  # start (line 20) and after the stops (30): the guard against the build
  # of today, whose session start settles the live subagents of a session
  # it continues unless the start is a /clear, and whose lookup of a task
  # and a lane is by the /clear line of the session that sends the event.
  # Replay: per-session client.
  @D864
  Scenario: a /branch does not settle the subagents it carries, leave them live under the original, or dismiss its result as another session's
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer types /branch, starting the session "S2", and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there
    Then an agent in the session "S2" that reads the run "r1" before either subagent stops sees "s2" and "s3" each "not yet ended", and none "ended without a stop event"
    And an agent that reads the run "r1" after the result sees no subagent of it "not yet ended"
    And a reader of the store by plain SQL finds the run "r1" closed at the moment the result arrived in the session "S2"

  # Rests on terminal-branch-after-workflow-finished (the notification at
  # line 29 in the original, SessionEnd "resume" 32, SessionStart "fork" 33,
  # three prompts in the branch at 35, 40 and 44, each turn's list of
  # background tasks empty). Replay: per-session client.
  @D863
  Scenario: a /branch made after the workflow finished carries nothing and leaves the finished run as it was
    Given a workflow whose run "r1" of 3 subagents finished in the session "S1", its result arrived there
    When the developer types /branch, starting the session "S2" with the source "fork", and types three prompts in the session "S2", each turn's list of background tasks empty
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch
    And an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", and not carried into the session "S2"
    And the context the session-start hook emits for the session "S2" carries no line about a run still open

  # Rests on no recording yet: waits for rec5d (a /branch with two subagents
  # working, then /exit in the branch choosing to stop tasks, before the
  # result). Replay: per-session client.
  @D863
  Scenario: a branch's exit while the workflow it carried still runs stops the run with the branch
    Given a workflow whose run "r1" was carried into the session "S2" by a /branch from the session "S1", with "s2" and "s3" "not yet ended"
    When the developer exits the session "S2", the client's session end event giving the reason "prompt_input_exit" and stopping the workflow with the session
    Then an agent that reads the run "r1" sees it "stopped with its session", the session "S2", and not as finished
    And an agent that reads the run "r1" sees "s2" and "s3" each "ended without a stop event", settled at the moment the session "S2" ended

  # Rests on terminal-branch-with-subagents-running cut after line 23 (the
  # branch's first Stop, the run still open), as the kill rows of
  # session-killed-with-workflow-running are cut. Replay: per-session
  # client, client ended by the test, then a later session's start.
  @D863 @D902
  Scenario: a branch killed with the carried run open is found gone once, as the branch, and the run reads stopped with the branch
    Given a workflow whose run "r1" was carried into the session "S2" by a /branch from the session "S1", with "s2" and "s3" "not yet ended"
    When the client's process is killed, sending no end for the session "S2", and the session "S3" starts in that checkout on the same machine
    Then an agent that reads the session "S2" sees it gone, noticed by the start of the session "S3"
    And an agent that reads the run "r1" sees it "stopped with its session", the session "S2", and "s2" and "s3" each "ended without a stop event"
    And a reader of the store by plain SQL finds no moment recorded at which "S1" was noticed gone, and the run "r1" stopped once

  # ---- a /clear inside a branch, and a branch of a cleared session (D891)

  # Rests on no recording yet: waits for rec5f (a /branch with two subagents
  # working, then /clear in the branch, the result, a prompt and an exit).
  # The chapter summary is test-made. Replay: per-session client.
  @D891
  Scenario: a /clear in a branch continues through the branch to the original, with the carried run in view and its lanes single
    Given a session "S1" with a chapter summary in the journal, whose workflow's run "r1" has "s2" and "s3" "not yet ended", and the session "S2" branched from it with /branch
    When the developer types /clear in the session "S2", starting the session "S3", and "s2" and "s3" stop under the session "S3" and the workflow's result arrives there
    Then the packet handed to the session "S3"'s agent carries the chapter summary of the session "S1" and names the run "r1" as still going, with 2 "not yet ended"
    And a reader of the store by plain SQL finds each of "s2" and "s3" with exactly one lane, none settled at the /clear
    And a reader of the store by plain SQL finds one run "r1", closed at the moment the result arrived in the session "S3"

  # Rests on no recording: terminal-clear-with-subagents-running and
  # terminal-branch-with-subagents-running are different sessions and are
  # not joined. What would bind it: a workflow launched, a /clear, then a
  # /branch while its subagents work. Replay: per-session client.
  @D891
  Scenario: a /branch of a session that continues a /clear carries the open run launched before the /clear
    Given a workflow whose run "r1" was launched in the session "S1" and has "s2" and "s3" "not yet ended" after a /clear started the session "S2"
    When the developer types /branch in the session "S2", starting the session "S3", and "s2" and "s3" stop under the session "S3" and the workflow's result arrives there
    Then the context the session-start hook emits for the session "S3" carries the line of the run "r1", still open, with 2 not yet ended
    And an agent that reads the run "r1" sees it finished, with each of "s2" and "s3" holding exactly one lane

  # ---- what a fork is told at its start (D869 as D889)

  # Rests on terminal-branch-with-subagents-running; the chapter summary and
  # the bookmark are test-made. Replay: per-session client.
  @D869
  Scenario: a branch is told in one line where it came from and the run that came with it, and is handed no re-orientation packet
    Given a session "S1" with a chapter summary and a bookmark in the journal, whose workflow's run "r1" has 3 subagents, "s1" ended and "s2" and "s3" "not yet ended"
    When the developer types /branch and the session "S2" starts with the source "fork"
    Then the context the session-start hook emits for the session "S2" carries neither the text of the chapter summary nor that of the bookmark the test wrote, no line of the checkout's own thread, and no developer turn
    And the context the session-start hook emits for the session "S2" carries one line saying the session was forked from "S1" as a branch
    And the context the session-start hook emits for the session "S2" carries the line of the run "r1" in the words the packet after a /clear uses, still open, with 3 subagents, 1 ended and 2 not yet ended

  # Rests on terminal-fork-session-flag (SessionStart "fork" at line 11, no
  # prompt id; the copy's prompt at line 13) and the committed projection
  # of the copy's transcript, placed where the field has it: no file at the
  # start (the coordinator's headless probe of --fork-session, 2.1.330), the
  # rows there by the copy's first prompt (D905, D907); the chapter summary
  # is test-made. Replay: per-session client.
  @D869 @D907
  Scenario: a copy is told in one line where it came from, and is handed no re-orientation packet and no run of the original
    Given a session "S1" with a chapter summary in the journal, ended by an exit
    When the developer starts the client with --continue --fork-session and the session "S2" starts with the source "fork", its transcript naming the session "S1"
    Then the context the session-start hook emits for the session "S2" carries neither the text of the chapter summary the test wrote nor a line of the checkout's own thread, and no developer turn
    And the context the hook emits at the session "S2"'s first prompt at or after the event that linked it carries one line saying the session was forked from "S1", as its transcript shows
    And the context the session-start hook emits for the session "S2" carries no line about a run

  # Rests on terminal-fork-session-flag with a test-made copy of the
  # transcript that names no session at the start and the first session's
  # id from the next event on (not a recording; rec5e's sidecar records
  # whether the transcript exists at each start). Replay: per-session client.
  @D865
  Scenario: a copy whose transcript names its original only after its start is told the origin is not known, and is linked at the first event whose transcript names it
    Given a session "S1" ended by an exit
    When the session "S2" starts with the source "fork", its transcript not yet naming "S1", and its next event arrives when its transcript names "S1"
    Then the context the session-start hook emits for the session "S2" carries one line saying the session is a fork whose origin the journal does not know
    And a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" from the moment of that next event

  # Rests on no recording: a test-made transcript whose carried rows name
  # two sessions, "S0" in the older rows and "S1" in the newer. Replay:
  # per-session client.
  @D865
  Scenario: a copy whose transcript names several sessions is forked from the session of its newest carried row
    Given the sessions "S0" and "S1", "S1" itself a fork of "S0"
    When the session "S2" starts with the source "fork", its transcript's carried rows naming "S0" and, in the newest of them, "S1"
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" and not from "S0"

  # Rests on terminal-fork-copy-takes-a-turn-then-stopped (rec5e: the copy's
  # start at line 18, its one prompt at 20, its Stop at 22 with an empty
  # list, its end given the reason "other" at 23) and the copy's provenance
  # row (via "background", the README's words), written before the prompt
  # in the first row and after it, before the Stop, in the second.
  # Replay: per-session client, the copy under a stand-in of its own.
  @D905 @D907
  Scenario Outline: a copy linked after its start is told where it came from once, at its first prompt at or after the event that linked it, <told>
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended"
    When the developer types /fork, the session "S2" starts with its transcript naming no session, and the transcript names "S1" <when>
    Then the context the session-start hook emits for the session "S2" carries one line saying the session is a fork whose origin the journal does not know
    And <told_then>

    Examples:
      | when                                              | told                                         | told_then                                                                                                                          |
      | by its prompt                                     | and at no later event                        | the context the hook emits at that prompt carries one line saying the session was forked from "S1", and no later event's carries it |
      | only after its prompt, by its turn's end          | and a copy with no later prompt is told none | no context any hook of the session "S2" emits carries a line saying the session was forked from "S1"                               |

  # ---- /fork and --fork-session: a copy, the original living on (D865 as D887, D866)

  # Rests on terminal-fork-copy-takes-a-turn-then-stopped (rec5e: the
  # copy's start at line 18 under a new id, no end for the original, the
  # copy's prompt at 20, the slow subagents' stops at 28 and 29 and the
  # notification at 30 under the original) and the copy's provenance row
  # (via "background", the README's words; the finished transcript is not
  # committed), written where the field has it: after the start, before
  # the first prompt (D905, D907). Replay: per-session client, the copy
  # under a stand-in of its own.
  @D865 @D869 @D907
  Scenario: a /fork while a workflow runs records the copy as forked from the original and leaves the run with the original
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working, in the session "S1"
    When the developer types /fork, the client starting the session "S2" with the source "fork" in another process and sending no end for the session "S1", and "s2" and "s3" stop under the session "S1" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1", known from the transcript of the session "S2"
    And the context the hook emits at the session "S2"'s first prompt at or after the event that linked it carries one line saying the session was forked from "S1" and that the open run "r1" stays with the session "S1"
    And an agent that reads the run "r1" right after the start of the session "S2" sees "s2" and "s3" each "not yet ended", none settled at that start
    And an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", with 3 lanes, each registered in the session "S1"
    And a reader of the store by plain SQL finds no row of the run "r1" or of its subagents under the session "S2"

  # Rests on rec5e (a /fork with the workflow running, the copy attached,
  # one prompt typed in it, left): on 2.1.330 the copy's list of background
  # tasks names none of the original's work, so the scenario has the one
  # reading, a list naming no task. A list naming the original's workflow
  # running was never shown by the client and its row is dropped (D1329).
  # Replay: per-session client.
  @D865
  Scenario: a copy's turn while the original's workflow runs, its list of background tasks naming no task, neither carries nor judges the original's run
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", and the session "S2" recorded as forked from "S1" as a copy from its first event on
    When the developer types a prompt in the session "S2" and its turn ends, its list of background tasks naming no task
    Then an agent that reads the run "r1" sees it open in the session "S1", with "s2" and "s3" each "not yet ended", not "stopped before finishing"
    And a reader of the store by plain SQL finds no row of the run "r1" or of its subagents under the session "S2"

  # Rows 1 and 2 rest on recordings: rec5e binds the claude stop row (the
  # copy stopped before the result); the exit row binds from a copy made by
  # `claude --resume <original> --fork-session` and exited with /exit in it
  # (fork-session-copy-exit-while-workflow-running, 2.1.332), because a copy
  # made by /fork, attached from a second terminal and exited there, fires
  # no session end (the client detaches to its agent list; rec-b6-r-copy-exit,
  # D1328). Row 3 rests on none: replay with the client ended by the test,
  # the copy under a stand-in of its own, then a later session's start.
  # Replay: per-session client.
  @D866
  Scenario Outline: a copy that <ending> while the original's workflow runs stops nothing of the original's
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", and the session "S2" recorded as forked from "S1" as a copy from its first event on
    When the session "S2" <ending>
    Then an agent that reads the session "S2" sees it <read>
    And an agent that reads the run "r1" sees it open in the session "S1", with "s2" and "s3" each "not yet ended", none settled
    And an agent that reads the session "S1" sees it live, with no end recorded

    Examples:
      | ending                                                                                    | read                                                     |
      | is stopped with claude stop, the client giving the reason "other"                         | ended, with the reason "other"                           |
      | is exited by the developer, the client giving the reason "prompt_input_exit"              | ended, with the reason "prompt_input_exit"               |
      | is killed, and the next session started in that checkout finds its process gone          | gone, noticed by the start of the next session           |

  # ---- no evidence, evidence arriving late, workers (D868, D867 as D888)

  # Rests on terminal-fork-session-flag, the transcript piece withheld, or
  # the test's copy of it with the first session's id removed (not a
  # recording). Replay: per-session client, the copy under a stand-in of
  # its own, so no process marker names the first session.
  @D868
  Scenario Outline: a fork whose transcript <transcript> reads as a fork whose origin is not known
    Given a session "S1" ended by an exit, the last session to start in that checkout
    When the session "S2" starts with the source "fork" in a new client process, its start naming no turn of another session and its transcript <transcript>, and its agent takes one turn
    Then an agent that reads the session "S2" sees it as a fork whose origin is not known
    And a reader of the store by plain SQL finds no link recorded between the session "S2" and the session "S1"
    And the context the session-start hook emits for the session "S2" carries one line saying the session is a fork whose origin the journal does not know

    Examples:
      | transcript              |
      | names no other session  |
      | cannot be read          |

  # Rests on terminal-exit-move-to-background (SessionEnd "prompt_input_exit"
  # at line 18, SessionStart "fork" at 19 with no prompt id, the "failed"
  # notification naming the original launch's task at 21, a list of
  # background tasks naming none at 26, SessionEnd "other" at 28) and the
  # committed projection of the fork's own transcript (D900, D901).
  # Replay: per-session client, the fork under a stand-in of its own.
  @D862 @D900
  Scenario: after "Move to background and exit" the run stays stopped with its session and carries the client's words from the fork's failed notification
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer exits choosing "Move to background and exit", the client ending the session "S1" with the reason "prompt_input_exit" and starting the session "S2" with the source "fork", and the first prompt of the session "S2" is the workflow's notification with the status "failed"
    Then an agent that reads the run "r1" sees it "stopped with its session" and not as finished
    And an agent that reads the run "r1" sees beside it the client's words, quoted and marked as the client's: the status "failed" and that the workflow could not be resumed
    And an agent that reads the run "r1" sees "s1" "ended with a summary" and "s2" and "s3" each "ended without a stop event"
    And a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a copy, known from its transcript, the workflow's notification then adding the client's words to the run "r1" that had stopped with "S1"

  # Rests on terminal-exit-move-to-background and the fork's transcript.
  # Replay: per-session client.
  @D862 @D900
  Scenario: the fork's failed notification does not reopen, finish or relaunch the stopped run
    Given a workflow whose run "r1" reads "stopped with its session" after the session "S1" was moved to the background, and the session "S2" forked from it
    When the workflow's notification with the status "failed" arrives in the session "S2", the client's next list of what runs in the background in the session "S2" names no task, and the session "S2" ends with the reason "other"
    Then a reader of the store by plain SQL finds one run "r1", not reopened, and no second run for that workflow
    And an agent that reads the run "r1" sees it "stopped with its session", not "stopped before finishing" and not finished
    And a reader of the store by plain SQL finds no line beside a result written for the run "r1"

  # Rests on terminal-branch-with-subagents-running. Replay: old install
  # (line 20 left out), per-session client; the branch's note after the
  # linking event (line 23) and its /clear are test-made.
  @D867 @D1180
  Scenario: a branch whose start the journal never saw is linked by the first event of the work it carried, and that work is followed from then
    Given an installation whose session-start hook is not wired for the source "fork", and a workflow whose run "r1" has "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer types /branch, the start of the session "S2" reaching none of the journal's hooks, the session "S2" takes a turn of its own, and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" registered as forked from "S1" at the first of its events that named a subagent or a task of the session "S1", with no start recorded
    And a reader of the store by plain SQL finds the turn the session "S2" took before that event kept under the session "S2"
    And an agent that reads the run "r1" sees it finished and carried into the session "S2", with each of "s2" and "s3" holding exactly one lane
    And a note the agent of the session "S2" writes through the tools after that event, and a /clear it types, are stamped with and continue from the session "S2"
    And an agent that reads the session "S2" sees that the journal never saw its start, so the moment of its start, the line it would have been told there and which session its own writes before that event belong to are not known

  # Rests on workflow-1-subagent-1-worker (the worker's session, lines 13 to
  # 18, its turn's list of background tasks empty at 17). Replay: default;
  # the second row leaves out the worker's start (line 14).
  @D867
  Scenario Outline: a session holding a worker's ticket is never read as a fork, its start <start>
    Given a workflow subagent that runs one worker through treecontext run
    When the worker's session runs and ends, its start <start>
    Then an agent that reads the worker's session sees it as the worker of its run and not as a fork

    Examples:
      | start                         |
      | seen by the journal           |
      | never reaching the journal    |

  # ---- who wrote it (D893)

  # Rests on terminal-branch-with-subagents-running and
  # terminal-fork-with-workflow-running; no recording holds a tool call in a
  # fork, so every note is test-made as the named agent. Replay: per-session
  # client.
  @D893
  Scenario Outline: a note the agent writes <where> is stamped with <session>
    Given the session "S1", its branch "S2" made with /branch or its copy "S2" made with /fork, as each row says
    When the agent writes a note through the tools <where>
    Then a reader of the store by plain SQL finds the note stamped with <session>

    Examples:
      | where                                                          | session            |
      | in the branch, after a /branch                                 | the session "S2"   |
      | in the copy, after a /fork                                     | the session "S2"   |
      | in the original, after a /fork                                 | the session "S1"   |
      | in the original, after a visit to the claude agents screen     | the session "S1"   |

  # ---- a /clear inside a copy (D892), and /resume of a branched original (D894)

  # Rests on no recording: no recording holds a /clear in a copy. The
  # chapter summary in "S1" is test-made. Replay: per-session client.
  @D892
  Scenario: a /clear in a copy with no chapter of its own points to the original's chapter as of the fork, and offers no target for supersession
    Given a session "S1" with the chapter summary "c1" in the journal, and the session "S2" forked from it as a copy with no chapter summary of its own
    When the developer types /clear in the session "S2" and the agent of the new session writes a chapter summary naming nothing to supersede
    Then the packet handed to the new session's agent says the session is a copy of "S1" made at the moment of the fork, names the chapter summary "c1" by its id, says how to read it, and does not say that no chapter summary exists
    And a reader of the store by plain SQL finds the chapter summary "c1" still live

  # Rests on no recording. What would bind it: a /branch while two subagents
  # work, then /resume on the original's id before the result. Replay:
  # per-session client.
  @D894 @D902
  Scenario: a /resume of the original after a /branch leaves the branch's work where it went, and the original is told so
    Given a workflow whose run "r1" was carried into the session "S2" by a /branch from the session "S1", with "s2" and "s3" "not yet ended"
    When the developer resumes the session "S1" with /resume on its id
    Then an agent that reads the run "r1" sees "s2" and "s3" each "not yet ended", none settled or retired at the resume, and the run carried into the session "S2"
    And the context the session-start hook emits for the resumed session "S1" carries one line saying the run "r1" went with the branch "S2"

  # ---- the count line (D870 as D890)

  # Rests on terminal-branch-with-subagents-running and
  # terminal-fork-with-workflow-running; the searches are test-made, as the
  # fork's agent right after the fork's start, before either subagent
  # stops. Replay: per-session client, the copy under a stand-in of its own.
  @D870
  Scenario Outline: an ordinary search in <fork> made while two subagents of the original work <counted>
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", with no summary
    When the developer makes <fork> "S2" and the agent of the session "S2" makes an ordinary search before either subagent stops
    Then the search reply's count line <counted>

    Examples:
      | fork                  | counted                                                                                |
      | a branch with /branch | says 2 subagent lanes of this session's chain have no summary, 2 of them not yet ended |
      | a copy with /fork     | says no subagent lane of this session's chain lacks a summary                          |

  # ---- install and the doctor (D871 as D895)

  @D871
  Scenario: install wires the session start for a fork
    Given a home with no earlier treecontext entries in the client's settings
    When the developer runs treecontext install of 0.1.0-beta.5
    Then the session-start hook is wired for the source "fork" beside the sources "startup", "resume", "clear" and "compact"

  @D871
  Scenario: the doctor names the fork's start as not wired on an install from before it, with what is lost and the command that wires it
    Given an installation made before 0.1.0-beta.5, whose session-start hook is wired for the sources "startup", "resume", "clear" and "compact" and not for "fork"
    When the developer runs the doctor
    Then the developer running the doctor sees the session start for a fork named as not wired, with what the journal does not capture because of it: a fork's start, its link known at the start, the line it is told, and, after a /branch, which session the agent's own writes and a later /clear belong to
    And the developer running the doctor sees the command that wires it, treecontext install

  # ---- strays (D872)

  # Rests on terminal-fork-with-workflow-running (lines 27 to 30 and 48 to
  # 51: each visit to the claude agents screen starts a session with the
  # agent type "claude" and ends it, and sends an end with the reason
  # "other" for a session id that had no start). Replay: default.
  @D872
  Scenario: a session end for a session the journal never saw start changes no run and is no capture gap
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended"
    When the developer opens the claude agents screen, the client starting a session with the agent type "claude" and ending it, and sending a session end with the reason "other" for a session id it never started
    Then a reader of the store by plain SQL finds no session registered for the id that never started
    And an agent that reads the run "r1" sees it open, with "s2" and "s3" each "not yet ended" as before
    And a reader of the store by plain SQL finds no capture-gap row written for that end

  # Rests on terminal-fork-with-workflow-running and the copy's transcript
  # piece, not committed yet. Both screen sessions start after the copy, so
  # this recording cannot show a screen session started before a fork; the
  # guard against linking by a guess is the D868 outline above. Replay:
  # per-session client.
  @D872
  Scenario: a claude agents screen session is an ordinary short session, never read as a fork or as the origin of one
    Given the session "S1" whose copy "S2" was made with /fork, and two visits to the claude agents screen while both lived
    When an agent reads each session of that checkout
    Then the agent sees each session of the claude agents screen as an ordinary session, started and ended, forked from none and with no fork recorded as coming from it
    And the agent sees the session "S2" forked from "S1" and from no session of the claude agents screen
