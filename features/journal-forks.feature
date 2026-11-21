Feature: Forks — a session the client starts as a fork of another, linked by evidence

  The client starts a session with the source "fork" in four ways: /branch,
  /fork, --fork-session, and "Move to background and exit". A fork is a new
  session that records where it came from once something shows it: the same
  client process, as at a /branch; its transcript naming the session it was
  copied from; or its first event naming a subagent or a task of another
  session. What a fork's own events name of the other session's work is
  followed into it, and nothing else. A fork is never placed in the line of
  sessions a /clear continues, since after a /fork both sessions live on,
  and it is never linked by a guess. The fork's agent has the conversation
  already, so it is told one line about where it came from and not handed a
  re-orientation packet.

  Rulings D860, D862 to D872 of 2026-11-21. D861 is the boundary; D873 to
  D876 are on the fence.
  Every Then here reads the store, a hook's emitted context, or a tool's or
  a command's reply, never a live reply.
  The recordings named are tests/fixtures/claude-code-hooks/2.1.330/.

  # ---- /branch: the original ends and its running work is followed into the branch (D860, D863, D864)

  # Rests on terminal-branch-with-subagents-running (SessionEnd "resume" at
  # line 19, SessionStart "fork" at 20 with the same prompt id, the two slow
  # subagents' calls and stops at 25 to 30, the notification at 31).
  @D860 @D863
  Scenario: a /branch while two subagents work carries the run into the branch, and its result closes the one run there
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, launched by the main agent of the session "S1"
    When the developer types /branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork" in the same client process, and "s2" and "s3" return from their calls and stop under the session "S2" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch, known by the same client process
    And a reader of the store by plain SQL finds each of "s2" and "s3" with exactly one lane, the one registered in the session "S1", holding its returned call and its stop from the session "S2"
    And an agent that reads the run "r1" sees it finished, launched in the session "S1" and carried into the session "S2" by a branch, with 3 subagents "ended with a summary"
    And a reader of the store by plain SQL finds one run "r1" and no second run for that workflow
    And the line the journal puts beside the workflow's result is emitted in the session "S2", with the counts of the run "r1"

  # Rests on terminal-branch-with-subagents-running.
  @D863
  Scenario: after a /branch the original reads as ended with the client's word and branched, never as gone or stopped
    Given a workflow whose run "r1" has "s2" and "s3" "not yet ended" in the session "S1"
    When the developer types /branch, the client ending the session "S1" with the reason "resume" and starting the session "S2" with the source "fork" in the same client process, and later the session "S2" ends by an exit after the workflow's result arrived
    Then an agent that reads the session "S1" sees it ended at the /branch, with the reason "resume", and branched to the session "S2"
    And an agent that reads the run "r1" sees it finished, not "stopped with its session"
    And a reader of the store by plain SQL finds no moment recorded at which the session "S1" was noticed gone

  # Rests on terminal-branch-with-subagents-running, read at the branch's
  # start (line 20) and after the stops (30): the guard against the build
  # of today, whose session start settles the live subagents of a session
  # it continues unless the start is a /clear, and whose lookup of a task
  # and a lane is by the /clear line of the session that sends the event.
  @D864
  Scenario: a /branch does not settle the subagents it carries, leave them live under the original, or dismiss its result as another session's
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer types /branch, starting the session "S2" in the same client process, and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there
    Then an agent in the session "S2" that reads the run "r1" before either subagent stops sees "s2" and "s3" each "not yet ended", and none "ended without a stop event"
    And an agent that reads the run "r1" after the result sees no subagent of it "not yet ended"
    And a reader of the store by plain SQL finds the run "r1" closed at the moment the result arrived in the session "S2"

  # Rests on terminal-branch-after-workflow-finished (the notification at
  # line 29 in the original, SessionEnd "resume" 32, SessionStart "fork" 33,
  # two turns in the branch with an empty list of background tasks).
  @D863
  Scenario: a /branch made after the workflow finished carries nothing and leaves the finished run as it was
    Given a workflow whose run "r1" of 3 subagents finished in the session "S1", its result arrived there
    When the developer types /branch, starting the session "S2" with the source "fork" in the same client process, and types two turns in the session "S2"
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1" as a branch
    And an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", and not carried into the session "S2"
    And the context the session-start hook emits for the session "S2" carries no line about a run still open

  # Rests on no recording: the branch recordings end the branch after the
  # result. What would bind it: a /branch while two subagents work, then
  # /exit in the branch choosing "Exit and stop tasks" before the result.
  @D863
  Scenario: a branch's exit while the workflow it carried still runs stops the run with the branch
    Given a workflow whose run "r1" was carried into the session "S2" by a /branch from the session "S1", with "s2" and "s3" "not yet ended"
    When the developer exits the session "S2", the client's session end event giving the reason "prompt_input_exit" and stopping the workflow with the session
    Then an agent that reads the run "r1" sees it "stopped with its session", the session "S2", and not as finished
    And an agent that reads the run "r1" sees "s2" and "s3" each "ended without a stop event", settled at the moment the session "S2" ended

  # ---- what a fork is told at its start (D869)

  # Rests on terminal-branch-with-subagents-running, the chapter summary and
  # the bookmark written into the store by the test before the replay.
  @D869
  Scenario: a branch is told in one line where it came from and the run that came with it, and is handed no re-orientation packet
    Given a session "S1" with a chapter summary and a bookmark in the journal, whose workflow's run "r1" has 3 subagents, "s1" ended and "s2" and "s3" "not yet ended"
    When the developer types /branch and the session "S2" starts with the source "fork" in the same client process
    Then the context the session-start hook emits for the session "S2" carries 0 chapter summaries, 0 bookmarks and 0 recent developer turns
    And the context the session-start hook emits for the session "S2" carries one line saying the session was forked from "S1" as a branch
    And the context the session-start hook emits for the session "S2" carries the line of the run "r1" in the words the packet after a /clear uses, still open, with 3 subagents, 1 ended and 2 not yet ended

  # Rests on terminal-fork-session-flag (SessionStart "fork" at line 11, no
  # prompt id) and a scrubbed piece of the copy's transcript, not committed
  # yet, that names the first session's id; the chapter summary is written
  # by the test before the replay.
  @D869
  Scenario: a copy is told in one line where it came from, and is handed no re-orientation packet and no run of the original
    Given a session "S1" with a chapter summary in the journal, ended by an exit
    When the developer starts the client with --continue --fork-session and the session "S2" starts with the source "fork" in a new client process, its transcript naming the session "S1"
    Then the context the session-start hook emits for the session "S2" carries 0 chapter summaries, 0 bookmarks and 0 recent developer turns
    And the context the session-start hook emits for the session "S2" carries one line saying the session was forked from "S1", as its transcript shows
    And the context the session-start hook emits for the session "S2" carries no line about a run

  # ---- /fork and --fork-session: a copy, the original living on (D865, D866)

  # Rests on terminal-fork-with-workflow-running (SessionStart "fork" at
  # line 21 under a new id, no end for the original, the slow subagents'
  # calls and stops at 31 to 36 and the notification at 37 under the
  # original) and a scrubbed piece of the copy's transcript naming the
  # original's id, not committed yet.
  @D865
  Scenario: a /fork while a workflow runs records the copy as forked from the original and leaves the run with the original
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" still working, in the session "S1"
    When the developer types /fork, the client starting the session "S2" with the source "fork" in another process and sending no end for the session "S1", and "s2" and "s3" stop under the session "S1" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1", known from the transcript of the session "S2"
    And an agent that reads the run "r1" right after the start of the session "S2" sees "s2" and "s3" each "not yet ended", none settled at that start
    And an agent that reads the run "r1" sees it finished, closed at the moment its result arrived in the session "S1", with 3 lanes, each registered in the session "S1"
    And a reader of the store by plain SQL finds no row of the run "r1" or of its subagents under the session "S2"

  # Rests on no recording: in terminal-fork-with-workflow-running the copy
  # ends after the original's result. What would bind it: a /fork while two
  # subagents work, then the copy ended, by `claude stop` and by an exit in
  # it, before the result arrives in the original.
  @D866
  Scenario Outline: a copy that <ending> while the original's workflow runs stops nothing of the original's
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", and the session "S2" forked from "S1" as a copy
    When the session "S2" <ending>
    Then an agent that reads the session "S2" sees it ended, with the reason <reason>
    And an agent that reads the run "r1" sees it open in the session "S1", with "s2" and "s3" each "not yet ended", none settled
    And an agent that reads the session "S1" sees it live, with no end recorded

    Examples:
      | ending                                                                       | reason              |
      | is stopped with claude stop, the client giving the reason "other"            | "other"             |
      | is exited by the developer, the client giving the reason "prompt_input_exit" | "prompt_input_exit" |

  # ---- no evidence, and evidence arriving late (D867, D868)

  # Rests on terminal-fork-session-flag, the transcript piece withheld or
  # given without the first session's id.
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
  # background tasks naming none at 26, SessionEnd "other" at 28).
  @D862
  Scenario: after "Move to background and exit" the run stays stopped with its session and carries the client's words from the fork's failed notification
    Given a workflow whose run "r1" has 3 subagents, "s1" finished and "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer exits choosing "Move to background and exit", the client ending the session "S1" with the reason "prompt_input_exit" and starting the session "S2" with the source "fork", and the first prompt of the session "S2" is the workflow's notification with the status "failed"
    Then an agent that reads the run "r1" sees it "stopped with its session" and not as finished
    And an agent that reads the run "r1" sees beside it the client's words, quoted and marked as the client's: the status "failed" and that the workflow could not be resumed
    And an agent that reads the run "r1" sees "s1" "ended with a summary" and "s2" and "s3" each "ended without a stop event"
    And a reader of the store by plain SQL finds the session "S2" recorded as forked from "S1", known from its first event, which named the task of the run "r1"

  # Rests on terminal-exit-move-to-background.
  @D862
  Scenario: the fork's failed notification does not reopen, finish or relaunch the stopped run
    Given a workflow whose run "r1" reads "stopped with its session" after the session "S1" was moved to the background, and the session "S2" forked from it
    When the workflow's notification with the status "failed" arrives in the session "S2", the client's next list of what runs in the background in the session "S2" names no task, and the session "S2" ends with the reason "other"
    Then a reader of the store by plain SQL finds one run "r1", not reopened, and no second run for that workflow
    And an agent that reads the run "r1" sees it "stopped with its session", not "stopped before finishing" and not finished
    And a reader of the store by plain SQL finds no line beside a result written for the run "r1"

  # Rests on terminal-branch-with-subagents-running replayed through an
  # install whose session-start hook has no entry for the source "fork",
  # so the branch's start (line 20) reaches none of the journal's hooks.
  @D867
  Scenario: a branch whose start the journal never saw is linked by the first event of the work it carried, and that work is followed from then
    Given an installation whose session-start hook is not wired for the source "fork", and a workflow whose run "r1" has "s2" and "s3" each inside a tool call that has not returned, in the session "S1"
    When the developer types /branch, the start of the session "S2" reaching none of the journal's hooks, the session "S2" takes a turn of its own, and "s2" and "s3" stop under the session "S2" and the workflow's result arrives there
    Then a reader of the store by plain SQL finds the session "S2" registered as forked from "S1" at the first of its events that named a subagent or a task of the session "S1", with no start recorded
    And a reader of the store by plain SQL finds the turn the session "S2" took before that event kept under the session "S2"
    And an agent that reads the run "r1" sees it finished and carried into the session "S2", with each of "s2" and "s3" holding exactly one lane
    And an agent that reads the session "S2" sees that the journal never saw its start, so the moment of its start and the line it would have been told there are not known

  # ---- the count line (D870)

  # Rests on terminal-branch-with-subagents-running and
  # terminal-fork-with-workflow-running, each search made by the test as the
  # fork's agent right after the fork's start, before either subagent stops.
  @D870
  Scenario Outline: an ordinary search in <fork> made while two subagents of the original work <counted>
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended", with no summary
    When the developer makes <fork> "S2" and the agent of the session "S2" makes an ordinary search before either subagent stops
    Then the search reply's count line <counted>

    Examples:
      | fork                  | counted                                                                                |
      | a branch with /branch | says 2 subagent lanes of this session's chain have no summary, 2 of them not yet ended |
      | a copy with /fork     | says no subagent lane of this session's chain lacks a summary                          |

  # ---- install and the doctor (D871)

  @D871
  Scenario: install wires the session start for a fork
    Given a fresh install of 0.1.0-beta.5
    When the hooks install wires are compared with the client's list of hook events
    Then the session-start hook is wired for the source "fork" beside the sources "startup", "resume", "clear" and "compact"

  @D871
  Scenario: the doctor names the fork's start as not wired on an install from before it, with what is lost and the command that wires it
    Given an installation made before 0.1.0-beta.5, whose session-start hook is wired for the sources "startup", "resume", "clear" and "compact" and not for "fork"
    When the developer runs the doctor
    Then the developer running the doctor sees the session start for a fork named as not wired, with what the journal does not capture because of it: a fork's start, its link known at the start and the line it is told
    And the developer running the doctor sees the command that wires it, treecontext install

  # ---- strays (D872)

  # Rests on terminal-fork-with-workflow-running (lines 27 to 30 and 48 to
  # 51: each visit to the `claude agents` screen starts a session with the
  # agent type "claude" and ends it, and sends an end with the reason
  # "other" for a session id that had no start).
  @D872
  Scenario: a session end for a session the journal never saw start changes no run and is no capture gap
    Given a workflow whose run "r1" in the session "S1" has "s2" and "s3" "not yet ended"
    When the developer opens the claude agents screen, the client starting a session with the agent type "claude" and ending it, and sending a session end with the reason "other" for a session id it never started
    Then a reader of the store by plain SQL finds no session registered for the id that never started
    And an agent that reads the run "r1" sees it open, with "s2" and "s3" each "not yet ended" as before
    And a reader of the store by plain SQL finds no capture-gap row written for that end

  # Rests on terminal-fork-with-workflow-running and the copy's transcript
  # piece, not committed yet.
  @D872
  Scenario: a claude agents screen session is an ordinary short session, never read as a fork or as the origin of one
    Given the session "S1" whose copy "S2" was made with /fork, and two visits to the claude agents screen while both lived
    When an agent reads each session of that checkout
    Then the agent sees each session of the claude agents screen as an ordinary session, started and ended, forked from none and with no fork recorded as coming from it
    And the agent sees the session "S2" forked from "S1" and from no session of the claude agents screen
