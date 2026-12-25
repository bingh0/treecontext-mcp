Feature: Journal agent surface — the parts the agent reads are product

  A journal no agent consults is dead weight. The agent-facing text — MCP
  tool descriptions, handshake instructions, hook reminders, the AGENTS.md
  block, the reference skill — is what turns the store into recall
  behavior, so it is specified and guarded like code. The channels must
  agree with each other, fit the platforms that carry them, and never
  describe a capability the running backend does not have.

  Charter detail (g): tool descriptions, hooks, and agent instructions as
  first-class surface. History: the verbose instruction variant measurably
  SUPPRESSED memory use before eval t10 caught it — prose here has
  behavioral consequences and gets measured, not assumed.

  Platform scope (ruled 2026-07-23): the MCP tool surface is universal —
  any MCP client gets the whole journal — and the library capture surface
  is platform-independent by contract. What is VERIFIED end-to-end is
  Claude Code, the reference platform. Hook adapters for other platforms
  exist in the tree unverified, and nothing the agent reads may claim
  them as working until each earns a live-payload pass — the
  never-advertise rule below, applied to platforms.

  @D8 @D382
  Scenario: every channel teaches the same session-start protocol
    Given a configured install
    When the handshake instructions, the session-start hook reminder, the AGENTS.md block, and the reference skill are read side by side
    Then each names status, then export, then query, in that order, before any other journal tool
    And each carries the gate phrase making orientation precede the user's request
    And the handshake and the AGENTS.md block each say that a session whose first message opens with treecontext's line naming it a worker skips that protocol

  @D39
  Scenario: the lexical backend never advertises machinery it lacks
    Given a server running on the lexical backend
    When the MCP handshake sends its instructions
    Then no tree-era checkpoint or summarize machinery is named
    And status never demands a summarize action
    # Telling the agent to run a tool the backend does not register
    # erodes trust in every other line of the instructions.

  @D412
  Scenario: the handshake names the clients whose sessions are captured
    Given a server running on the lexical backend
    When the MCP handshake sends its instructions
    Then they say that hooks capture a session on Claude Code, and on Codex CLI or Antigravity CLI where their hooks are installed and running, and that elsewhere only what the agent inserts is kept
    # Ruled 2026-11-10: which clients receive the re-orientation packet
    # is said in the README (journal-clients, D412), not here. The card
    # is capped at 2048 bytes (D210) and the sentence did not fit beside
    # the clauses other scenarios pin; an agent acts on none of it.
    # The line read "On Claude Code, hooks auto-capture …; elsewhere only
    # what you insert is kept" until D412: true of its day, and a Codex
    # agent told it is uncaptured inserts what its hooks already keep.
    # The server cannot know whether a client's hooks are trusted or
    # written, so the line is conditional, and the README carries the
    # versions. A Codex main is handed the packet at a fresh start (D410);
    # agy's SessionStart may be able to add to a session, unrecorded, so
    # an agy agent is handed none in beta.4 (D416).

  @D39
  Scenario: the media guidance in the lexical instructions is honest
    Given a server running on the lexical backend
    When the MCP handshake sends its instructions
    Then they tell the agent to attach a media_ref to file insertions
    And an entry inserted with a media reference exports with the media reference intact
    # Rewritten from its @bug form when the media path landed 2026-07-23:
    # the guidance stays only as long as the backend delivers it. The
    # never-advertises scenario above guards the class; this pins the one
    # instance that was caught advertising a dropped capability in the wild.

  @D8
  Scenario: instructions survive the platform's size cap un-truncated
    Given a server running on the lexical backend
    When the MCP handshake sends its instructions
    Then the default instruction text fits under the cap whole
    # A truncated instruction block silently drops whatever came last;
    # fitting is a spec obligation, not a formatting nicety.

  @D8
  Scenario: the instructions explain the preview marker before the agent meets one
    Given a server running on the lexical backend
    When the MCP handshake sends its instructions
    Then they describe the availability marker and name the export tool it points to
    # The marker's runtime behavior — where it appears, that export returns
    # the full content — is journal-recall's scenario. This pins only that
    # the agent is told about it up front, because a marker nobody
    # explained reads as decoration and gets ignored.

  @D8
  Scenario: gap markers are explained where the agent will meet them
    Given a journal containing capture-gap entries
    When the MCP handshake sends its instructions
    Then the instructions state that gap entries mark holes to be trusted over assumed completeness

  @D39
  Scenario: tool schemas describe only what the backend does
    Given a running journal server
    When the MCP handshake registers its tool schemas
    Then no parameter description names retrieval machinery the backend lacks
    And a parameter accepted only for compatibility says so in its description
    # Found at critic pass 3 (2026-07-25): the query schema still described
    # subtree drilling, multimodal retrieval, and dense fusion after the
    # tree era left — the never-advertises scenario above covers the
    # handshake instructions, but tool schemas are the most-read channel
    # of all. Spec-ahead: binds with the search-modes wave, which owns
    # reconciling the mode surface with lexical reality.

  @D43
  Scenario: the tool surface is exactly the ruled set
    Given a running journal server
    When the MCP handshake registers its tools under the full policy
    Then the eight journal tools and no others are present
    # "Under the full policy" is load-bearing, not filler: journal-policy
    # owns the tiers, where the registered set shrinks to three tools
    # (read_only) or four (contributor). This scenario pins the ceiling —
    # full's membership — the tiers subtract from it, never add.
    # Added at critic pass 4 (2026-07-26), pinning the two rulings that
    # shrank the surface: the feedback tool left by ruling (2026-07-25,
    # on the fence) and the code tool left with the deletion phase. Every
    # registered tool is context tax on every session (the t10 lesson),
    # so membership itself is spec: a tool appearing or vanishing is an
    # owner decision made in a feature-file diff, never silent drift.

  @D8
  Scenario: installing the AGENTS.md block twice yields one block
    Given a repository where the init command has already added its block
    When init runs again
    Then the block appears once, updated in place

  # The hackathon interview of 2026-10-05 to 2026-10-07 added the
  # checkpoint protocol to what the instructions must teach (D174), and
  # ruled that re-orientation scenarios bind on the packet and on these
  # instructions, never on a live model reply (D188).

  @D174
  Scenario: the instructions teach the checkpoint protocol
    Given an agent connected to the server
    When it reads the handshake instructions
    Then the agent reads that two kinds of checkpoint exist, the bookmark the stop hook writes and the chapter summary written on the developer's word
    And the agent reads the word that writes a chapter summary
    And the agent reads what the first reply after a /clear shows, in order
    And the agent reads the steps of a handoff through the shared repository

  @D188
  Scenario: the instructions tell the agent to show the packet first after a clear
    Given an agent connected to the server
    When it reads the handshake instructions
    Then the agent reads that its first reply after a /clear opens with the re-orientation packet shown to the developer as is

  @D173
  Scenario: the instructions tell the agent to suggest a clear after a chapter summary
    Given an agent connected to the server
    When it reads the handshake instructions
    Then the agent reads that after writing a chapter summary it suggests that this is a good moment to /clear

  @D179
  Scenario: the instructions name doctor as the first move when something looks wrong
    Given an agent connected to the server
    When it reads the handshake instructions
    Then the agent reads that when capture or recall looks wrong it runs doctor before anything else

  @D264
  Scenario: the handshake keeps its orientation query and the skill says what ranks where
    Given an agent connected to the server
    When it reads the handshake instructions and the reference skill
    Then the handshake's second session-start step is the free-text orientation query, described as recovering the thread around the resume pointers
    And the skill's search paragraph states the ranking order: the developer's directives and curated notes first, assistant prose and captured tool output below them, treecontext's own echoes found by their tool name
    And the query tool offers no parameter for orientation beyond those it had
    # A beta tester's agent, 2026-10-09, got its cold start from step one
    # alone and its noise from step two; with the recall cut in force the
    # second step answers from curated rows, and the text says what ranks
    # where rather than teaching a workaround (D264).

  @D1872 @D56 @D264
  Scenario: an agent that asks what it worked on recently is told to name the period, since an order by time does not
    Given a journal whose three strongest matches for "rotor" are thirty days old, and one weaker match written two hours ago
    When the agent searches it for three entries, newest first
    Then the reply holds the three old entries and not the newer one
    When the agent searches it as the reference skill says for "what was I working on recently", for the last day
    Then the reply holds the entry written two hours ago alone
    And the skill says, ahead of that line, that the period is chosen by time_range and that the order alone can miss a newer, weaker match
    And the query tool's description of the order says that a newer, weaker match may be missing, and to name the period for a period
    # A listing in order of time holds the strongest matches (D56), as
    # ruled; the skill's line promised the newest.

  @D210
  Scenario: the handshake stays a card and the long form lives in the skill reference
    Given an agent connected to the server
    When it reads the handshake instructions
    Then the agent reads the whole checkpoint protocol in under 2500 characters of handshake text
    And the agent reads where the protocol's long form can be loaded on demand

  # The headless build (D382, 2026-11-07): a worker of the ticket door
  # begins from its first message, which already holds its brief and the
  # checkpoint in effect, and pays for no orientation routine.

  @D382
  Scenario: a worker's own server tells it to begin from its first message
    Given a worker the ticket door started, with its ticket and its lane in its environment
    When the worker's own treecontext server sends its handshake
    Then the instructions say the worker's first message holds its brief and the checkpoint in effect, and to begin there
    And the instructions name no session-start routine of status, export and query
    And the checkpoint protocol and the availability marker are still there, in under 2500 characters

  @D382
  Scenario: a lane named in the environment without its ticket gets the ordinary handshake
    Given a treecontext server started with a worker lane in its environment that the ticket beside it does not describe
    When the server sends its handshake
    Then the instructions carry the session-start routine as every other session's do

  @D382 @D399
  Scenario: the instruction block tells a worker to skip the session-start routine, in one line
    Given install has written its instruction block for Codex CLI and for Antigravity CLI
    When an agent reads the block
    Then the agent reads one line saying that a session whose first message opens with treecontext's line naming it a worker of a run, or saying its instructions were invalid, skips the session-start routine
    And the block's session-start steps are otherwise as before

  @D382 @D298 @D291
  Scenario Outline: the first message the ticket door composes for <case> opens with the line the block names
    Given <case>
    When the ticket door starts the worker
    Then the worker's first message opens with the line the instruction block names

    Examples:
      | case                                                        |
      | a worker with a key and a brief in effect                   |
      | a one-off worker whose ticket says it has no key            |
      | a worker whose ticket is truncated after the role "builder" |
      | a worker run once more for a missing checkpoint             |
    # The fourth row (owner, 2026-11-09, recorded under D382) is the
    # send-back's re-run of D291: its first message is the second run's,
    # read where the re-run's process receives it through the real door,
    # never the first run's and never the composer called on its own.
