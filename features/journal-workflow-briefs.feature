Feature: Workflow briefs — briefed subagents, briefs for catch-all types, and the tree of workers inside a dynamic workflow

  A dynamic workflow, launched through Claude Code's Workflow tool, is a
  run of its own. A subagent of a named agent type that a brief addresses
  belongs to both that run and the run its brief names, linked both ways;
  it starts with its brief and the checkpoint in effect as any leg does.
  Default subagents are handed no brief. A brief for the role every
  default subagent shares is refused, and one already stored is no longer
  handed out; a brief for a built-in type is kept, with one line on its
  reach. A brief stays in effect until its run is closed, and is never in
  effect unseen. Many subagents under one key each write a number of
  their own. A worker a workflow's subagent starts sits under that
  subagent, and the run reads as a tree from the top, at any depth.

  Rulings D499, D500, D502, D503, D505, D506, D507, D508, D530, D531,
  D532, D534, D549, D633 of the beta.5 interview, 2026-11-15 to 2026-11-18.
  Every Then here reads the store, the context a hook emits, the line
  beside a workflow's result, or a tool's reply, never a live reply.

  @D499
  Scenario: a briefed subagent of a workflow is registered in both the workflow's run and its brief's run
    Given a brief for the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    And a workflow launch whose script starts 1 subagent of the type "reviewer" and 2 subagents of the type "workflow-subagent"
    When the workflow's 3 subagents are registered
    Then an agent that reads the workflow's run sees 3 subagents listed, the reviewer among them
    And a reader of the store by plain SQL finds the reviewer's lane naming the workflow's run and the run "login-rework" with the key "login-form"
    And an agent that reads the workflow's run sees "login-rework" and "login-form" beside the reviewer and beside neither default subagent

  @D499
  Scenario: the brief's run names the workflow launch each of its legs ran in
    Given a brief for the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    And a reviewer leg of that brief that ran in a first workflow launch
    When a second workflow launch starts a subagent of the type "reviewer"
    Then an agent that reads the run "login-rework" sees the first leg beside the first launch's run and the second leg beside the second launch's run

  @D500
  Scenario: a workflow's reviewer starts from its brief and the checkpoint in effect and writes the next number
    Given a brief for the agent type "reviewer" naming the run "login-rework", the key "login-form" and the reviewer as its checkpointer
    And checkpoint number 3 in effect under the key "login-form"
    When a workflow's script starts a subagent of the type "reviewer", which writes a checkpoint and stops
    Then the context the subagent-start hook emits for the reviewer carries the brief and checkpoint number 3's text whole
    And a reader of the store by plain SQL finds no query in the reviewer's lane before that context
    And the harness looking up the key "login-form" receives checkpoint number 4, superseding number 3

  @D500
  Scenario: a default subagent beside a briefed reviewer is a default subagent as any other
    Given a brief for the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    And a workflow's script that starts 1 subagent of the type "reviewer" and 2 subagents of the type "workflow-subagent"
    When the workflow runs and its result arrives
    Then the context the subagent-start hook emits for each default subagent carries no brief
    And the harness looking up the key "login-form" receives no checkpoint written by either default subagent
    And a reader of the store by plain SQL finds a lane for each default subagent holding its tool calls and a summary row
    And the subagent-stop hook's output blocks neither default subagent's stop

  @D500
  Scenario: the lanes of a workflow's reviewer and of a default subagent are reached by every route they belong to
    Given a reviewer subagent of a workflow that worked under the brief naming the run "login-rework" and the key "login-form"
    And a default subagent of the same workflow launch
    When an agent reads the role "reviewer", then the workflow's run, then the run "login-rework" under the key "login-form", then asks for the default subagent by its id
    Then each of the agent's three replies, to the read of the role, of the workflow's run and of the brief's run and key, carries the reviewer's lane id
    And the agent's reply to the read of the workflow's run and its reply to the read by id each carry the default subagent's lane id

  @D500 @D499
  Scenario Outline: a launch of <reviewers> reviewers and <defaults> default subagents under checkpoint number <start>
    Given a brief for the agent type "reviewer" naming the run "login-rework", the key "login-form" and the reviewer as its checkpointer
    And checkpoint number <start> in effect under the key "login-form"
    And a workflow's script that starts <reviewers> subagents of the type "reviewer" and <defaults> subagents of the type "workflow-subagent"
    When the workflow runs and its result arrives
    Then an agent that reads the workflow's run sees <total> subagents listed, with "login-rework" and "login-form" beside each of the <reviewers> reviewers
    And the context the subagent-start hook emits for each reviewer carries checkpoint number <start>
    And a reader of the store by plain SQL finds <defaults> lanes of the type "workflow-subagent", none handed a brief
    And an agent that reads the run "login-rework" sees this workflow launch named beside each of its <reviewers> reviewer legs
    And an agent that reads the role "reviewer" sees <reviewers> lanes from this launch, each with its own id

    Examples:
      | reviewers | defaults | total | start |
      | 1         | 2        | 3     | 3     |
      | 1         | 0        | 1     | 3     |
      | 1         | 2        | 3     | 1     |
      | 1         | 64       | 65    | 3     |
      | 1         | 2        | 3     | 64    |
      | 2         | 2        | 4     | 3     |

  @D549
  Scenario Outline: <count> reviewers in one launch that start from checkpoint number <start> each write a number of their own
    Given a brief for the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    And checkpoint number <start> in effect under the key "login-form"
    When a workflow's script starts <count> subagents of the type "reviewer" and each writes a checkpoint
    Then the context the subagent-start hook emits for each of the <count> reviewers carries checkpoint number <start>
    And the harness looking up the key "login-form" receives <count> checkpoints in effect, numbered <first> to <last>, no number written twice
    And the line beside the workflow's result says <count> subagents worked under the brief
    And the line beside the workflow's result <naming>

    Examples:
      | count | start | first | last | naming                                                  |
      | 1     | 3     | 4     | 4    | names the reviewer with checkpoint number 4             |
      | 2     | 3     | 4     | 5    | names each reviewer with the checkpoint number it wrote |
      | 64    | 3     | 4     | 67   | names reviewers with the checkpoint each wrote until one more would bring the line to 3000 characters, and counts the others, the named and the counted making 64 |
      | 64    | 1     | 2     | 65   | names reviewers with the checkpoint each wrote until one more would bring the line to 3000 characters, and counts the others, the named and the counted making 64 |

  @D549
  Scenario: many workflow reviewers sent back once each leave all their checkpoints in effect for the lookup
    Given a workflow launch of 64 subagents of the type "reviewer" under the brief naming the reviewer as checkpointer of the key "login-form", with checkpoint number 3 in effect
    When each of the 64 reviewers first stops with no checkpoint written, then writes a checkpoint and stops, and the harness looks up the key "login-form"
    Then the subagent-stop hook's output blocks each of the 64 first stops once, naming the key "login-form"
    And the harness receives 64 checkpoints in effect and a line saying 64 are in effect, with no one of them returned alone

  @D502
  Scenario: a brief addressed to the role "workflow-subagent" is refused with the reason and the way to brief a workflow
    Given a store holding no brief
    When someone writes a brief addressed to the role "workflow-subagent" naming the run "login-rework" and the key "login-form"
    Then a reader of the store by plain SQL finds no brief row
    And the writer of the brief receives a refusal saying the role is every default subagent of every workflow, so a brief for it cannot reach only the subagents meant
    And the same reply says a workflow's subagents are briefed through a named agent type

  @D503
  Scenario: a refused brief for "workflow-subagent" makes no subagent of a later workflow a leg of its run
    Given an open run "login-rework" with 1 leg, a reviewer
    And someone wrote a brief addressed to the role "workflow-subagent" naming the run "login-rework" and the key "login-form"
    When a later, unrelated workflow starts 3 subagents of the type "workflow-subagent" and its result arrives
    Then an agent that reads the run "login-rework" sees exactly 1 leg listed, the reviewer
    And a reader of the store by plain SQL finds 3 lanes of the type "workflow-subagent", each naming the later workflow's run as its only run

  @D532
  Scenario: a stored brief for "workflow-subagent" from before beta.5 is kept as written and no longer handed out
    Given a store written before 0.1.0-beta.5 holding a brief addressed to the role "workflow-subagent" under the open run "login-rework", and checkpoint number 3 under the key "login-form"
    When 0.1.0-beta.5 runs on that store and a workflow starts a subagent of the type "workflow-subagent"
    Then the context the subagent-start hook emits for that subagent carries no brief
    And a reader of the store by plain SQL finds the brief row, the run "login-rework" and checkpoint number 3 unchanged byte for byte

  @D532
  Scenario Outline: <reader> names a stored brief for "workflow-subagent" as no longer handed out
    Given a store written before 0.1.0-beta.5 holding a brief addressed to the role "workflow-subagent" under the open run "login-rework"
    When 0.1.0-beta.5 runs on that store and <reader> is read
    Then <reader> names that brief as no longer handed out because it is addressed to every default subagent
    And <reader> says a workflow's subagents are briefed through a named agent type

    Examples:
      | reader                   |
      | the session-start packet |
      | the status               |
      | the doctor               |

  @D534
  Scenario Outline: a brief addressed to the built-in type <type> is stored with one line on its reach
    When someone writes a brief addressed to the agent type <type> naming the run "login-rework" and the key "login-form"
    Then a reader of the store by plain SQL finds the brief row for <type>
    And the writer of the brief receives one line saying <type> is a built-in type shared by every subagent of that kind, inside a workflow and outside one, so the brief reaches all of them until its run is closed
    And the same line says a custom agent type reaches only its own

    Examples:
      | type              |
      | `general-purpose` |
      | `Explore`         |
      | `Plan`            |

  @D534
  Scenario: a brief for `general-purpose` reaches its subagents outside a workflow and inside one
    Given a brief addressed to the agent type `general-purpose` naming the run "login-rework" and the key "login-form"
    When the main agent starts a `general-purpose` subagent through the Agent tool, and a workflow starts a `general-purpose` subagent that writes checkpoint number 4 under the key "login-form" and its result arrives
    Then the context the subagent-start hook emits for the Agent tool's subagent carries the brief
    And the context the subagent-start hook emits for the workflow's `general-purpose` subagent carries the brief
    And the line beside the workflow's result names the workflow's subagent with the run "login-rework" and checkpoint number 4

  @D534
  Scenario: a brief for a custom agent type draws no line on a built-in type's reach
    When someone writes a brief addressed to the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    Then the writer of the brief receives a reply with no line on a built-in type's reach

  @D505
  Scenario: a brief stays in effect across sessions and workflow launches until its run is closed
    Given a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written in an earlier session
    When a new session starts and a workflow it launches starts a subagent of the type "reviewer"
    Then the context the subagent-start hook emits for the reviewer carries the brief

  @D505
  Scenario: closing a brief's run ends the brief
    Given a brief for the agent type "reviewer" naming the run "login-rework" and the key "login-form"
    And the run "login-rework" closed
    When a workflow starts a subagent of the type "reviewer"
    Then the context the subagent-start hook emits for the reviewer carries no brief

  @D505
  Scenario Outline: <reader> names every brief in effect, one written <written> days ago and last handed out <handed> days ago
    Given a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written <written> days ago and last handed out <handed> days ago
    And a brief for the agent type `general-purpose` naming the open run "search-rework" and the key "search-box", written 9 days ago and last handed out 0 days ago
    When <reader> is read
    Then <reader> names the brief with the role "reviewer", the run "login-rework", the key "login-form", its writing <written> days ago and its last handing out <handed> days ago
    And <reader> says that closing the run "login-rework" ends the brief
    And <reader> names the brief with the role `general-purpose`, the run "search-rework", the key "search-box", its writing 9 days ago and its last handing out 0 days ago
    And <reader> says that closing the run "search-rework" ends the brief for `general-purpose`

    Examples:
      | reader                   | written | handed |
      | the session-start packet | 9       | 9      |
      | the status               | 9       | 9      |
      | the doctor               | 9       | 9      |
      | the session-start packet | 0       | 0      |
      | the status               | 64      | 9      |
      | the doctor               | 64      | 0      |

  @D505
  Scenario Outline: an unrelated launch of <launch> subagents with <briefed> reviewers names each reviewer beside the result
    Given a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written 9 days ago
    When a workflow that has nothing to do with "login-rework" starts <briefed> subagents of the type "reviewer" among its <launch>, each writing a checkpoint, and its result arrives
    Then the line beside the workflow's result names each of the <briefed> reviewers by its id with the run "login-rework" and the checkpoint number it wrote there

    Examples:
      | briefed | launch |
      | 2       | 64     |
      | 1       | 64     |
      | 1       | 1      |
      | 2       | 3      |

  @D506
  Scenario: an old brief and the subagent that joins its run are said by name
    Given a brief for the agent type "reviewer" naming the open run "login-rework" and the key "login-form", written 9 days ago
    When a session starts, and an unrelated workflow starts a subagent of the type "reviewer" that writes checkpoint number 4 under "login-form" and its result arrives
    Then the session-start packet names the brief with the role "reviewer", the run "login-rework" and the key "login-form"
    And the line beside the workflow's result names the reviewer subagent by its id with the run "login-rework" and checkpoint number 4

  @D507
  Scenario: a worker a workflow's subagent starts makes the run read as a tree
    Given a workflow of 3 default subagents whose second subagent starts 1 headless worker through `treecontext run` with a ticket naming the role "builder" and the key "login-form", waits for it, and ends with a final message
    When the workflow's result arrives and the agent that launched the workflow reads the workflow's run
    Then a reader of the store by plain SQL finds the worker's lane holding its own rows and its summary and no row of the subagent
    And a reader of the store by plain SQL finds the worker's lane naming the second subagent as the one that started it and the workflow's run
    And a reader of the store by plain SQL finds the second subagent's lane holding the call that started the worker and no row whose writer is the worker
    And the agent sees 4 lanes, 3 marked subagent and 1 marked worker, the worker listed under the second subagent and naming it as its starter, without opening any lane's rows
    And a reader of the store by plain SQL finds the worker's registration carrying the role "builder" and the key "login-form" marked declared, unchanged from the ticket

  @D507
  Scenario Outline: the line beside the result counts <workers> workers apart from <subagents> subagents
    Given a workflow of <subagents> default subagents, one of which starts <workers> headless workers through `treecontext run` and waits for them
    When the workflow's result arrives
    Then the line beside the workflow's result counts <subagents> subagents and, apart from them, <workers> workers
    And an agent that reads the workflow's run sees the <workers> workers listed under the subagent that started them

    Examples:
      | subagents | workers |
      | 3         | 1       |
      | 1         | 1       |
      | 64        | 1       |
      | 3         | 2       |
      | 3         | 64      |

  @D508
  Scenario: a workflow's workers are not hung under a session instead of the subagent that started them
    Given a workflow whose subagent "agent-a2" starts one headless worker before a `/clear` and whose subagent "agent-a3" starts one after it
    When the workflow's result arrives
    Then a reader of the store by plain SQL finds the first worker's lane naming the subagent "agent-a2" and the workflow's run
    And the same reader finds the second worker's lane naming the subagent "agent-a3" and the workflow's run
    And the same reader finds 2 worker lanes naming the one workflow's run

  @D530
  Scenario Outline: a chain of <depth> workers under one workflow subagent reads as a tree <depth> levels deep
    Given a workflow subagent "agent-a2" that starts a headless worker, each worker in turn starting the next, <depth> workers in all
    When the workflow's result arrives and an agent reads the workflow's run from the top
    Then the agent's reply carries all <depth> workers, each with its own lane and summary, each saying it is a worker and naming the lane that started it
    And the agent sees the first worker under "agent-a2" and worker number <depth> under worker number <parent>

    Examples:
      | depth | parent |
      | 2     | 1      |
      | 3     | 2      |
      | 64    | 63     |

  @D530
  Scenario: the workflow's run closes at its result while a worker is still going
    Given a workflow subagent "agent-a2" that started a headless worker left running detached
    When the workflow's result arrives with that worker still going
    Then an agent that reads the workflow's run sees the run closed
    And the agent sees the worker under "agent-a2" reading "not yet ended"
    And the line beside the workflow's result says a worker is still going

  @D530 @D633
  Scenario: a worker that outlived its workflow's result stops reading not yet ended when it finishes or is noticed gone
    Given a closed workflow run whose two workers under "agent-a2" read "not yet ended", both on this host
    When the first worker finishes with its last output "lint clean", and the second worker's process exits without a summary and the status call next reads the registry on this host
    Then an agent that reads the workflow's run sees the first worker under "agent-a2" with its summary "lint clean" and no longer reading "not yet ended"
    And the agent sees the second worker under "agent-a2" no longer reading "not yet ended"
    And a reader of the store by plain SQL finds the second worker's registration reading retired as a phantom, with the moment it was noticed and the status call as what noticed it
    And the same reader finds no summary row and no exit time for the second worker

  @D531
  Scenario Outline: a worker whose ticket declares <declared> as its parent sits under the subagent whose lane made the call
    Given a workflow subagent "agent-a2" whose lane holds the captured call that started a headless worker
    And the worker's ticket declares as its parent <declared>
    When an agent reads the workflow's run
    Then the agent sees the worker under "agent-a2"
    And the agent sees <declared> beside the worker as its parent marked declared, and a line saying the two parents differ
    And a reader of the worker's registration by plain SQL finds <declared> as its parent, unchanged and marked declared

    Examples:
      | declared                 |
      | the session "s1"         |
      | the name "night-shift"   |

  @D531
  Scenario: a worker whose starting call the journal did not capture is placed by its ticket alone
    Given a headless worker whose ticket declares the parent "agent-a2" and whose starting call no lane of the workflow holds
    When an agent reads the workflow's run
    Then the agent sees the worker under "agent-a2", marked declared

  @D633
  Scenario: a worker whose ticket declares the subagent that started it is shown under that subagent once
    Given a workflow subagent "agent-a2" whose lane holds the captured call that started a headless worker
    And the worker's ticket declares as its parent the subagent "agent-a2"
    When an agent reads the workflow's run
    Then the agent's reply lists the worker exactly once, under "agent-a2"
    And the agent's reply carries no line saying the worker's two parents differ
