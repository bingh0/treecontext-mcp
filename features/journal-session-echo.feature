Feature: Echo-correlated session identity — the store's own capture attributes its curated writes

  The capture pipeline echoes every treecontext tool call back into
  staging with the hook's session id, and the echo's output names the
  curated row the call touched. The drain correlates each echo with
  that row and upgrades its attribution to exact, causal identity. A
  missing echo degrades to the insert-time ladder; it never invents an
  id.

  @D86
  Scenario: a curated insert unresolved at write time is healed by its own echo
    Given a curated insert whose ladder resolution came up absent
    And the hook's echo of that insert sits in staging
    When the drain runs
    Then the row carries the echo's session id with source "echo"
    And the row's session-key column agrees with the healed metadata

  @D86
  Scenario: an export taken before the drain shows the pre-heal state honestly
    Given a curated insert awaiting its echo
    When the journal is exported before the drain runs
    Then the exported row shows the provisional attribution
    And the same export after the drain shows the echo attribution

  @D86
  Scenario: the echo outranks a freshest-beacon guess that disagrees
    Given a curated row the ladder attributed by beacon unanimity
    And an in-window echo naming a different session
    When the drain runs
    Then the row carries the echo's session id with the displaced guess preserved in the trace field

  @D86
  Scenario: an exact insert-time attribution is never overwritten
    Given a curated row attributed by an explicit client header
    And an in-window echo naming a different session
    When the drain runs
    Then the row's attribution and source are unchanged

  @D86 @D391
  Scenario: a dedup-hit echo cannot re-stamp the older original
    Given an old attributed curated row
    And a new identical insert from another session of the same lane that deduplicated onto it
    When the drain processes the new insert's echo
    Then the old row's attribution and session-key column are unchanged

  @D86 @D391
  Scenario: identical concurrent inserts from two sessions of one lane disclose their ambiguity
    Given two sessions of one lane that insert identical content within one correlation window
    And curated dedup collapsed them to a single row
    When the drain processes both echoes
    Then the row is flagged ambiguous with both session ids as candidates

  @D86
  Scenario: a capture-disabled server's inserts keep their ladder attribution
    Given a server with capture off whose insert resolved by beacon unanimity
    When the drain runs with no echo present
    Then the row keeps the beacon attribution unchanged
    And no session id is invented

  @D86
  Scenario: an echo stranded by a crash heals the row on the next start
    Given a curated insert whose echo was staged but the server died before draining
    When a new server opens the store and its drain runs
    Then the row carries the echo's session id with source "echo"

  @D86
  Scenario: an insert whose input overflows the echo preview still correlates
    Given a curated insert long enough that its echo truncates the input preview
    When the drain runs
    Then the row carries the echo's session id with source "echo"

  @D86
  Scenario: a failed insert's echo heals nothing
    Given a rejected insert whose echo carries only the error payload
    When the drain runs
    Then no curated row gains an attribution from that echo

  # On Windows a server cannot be told apart by its client's process, so a
  # call's own record says which session made it (D1810).

  @D1810 @D1812
  Scenario: with two windows open on one project, a call is answered for the window that made it
    Given two sessions of the main checkout are live over one store and the server of the first cannot tell its session by its client's process
    And the second session was prompted last
    When the first session's agent asks for the status and then writes a note
    Then the status lists the main checkout's own lane
    And the note is filed under the first session with its own agent as the writer, before any echo is read

  @D1810
  Scenario: a conversation resumed under its older id is told from the id its window started with
    Given one window whose start registered a new session and whose conversation runs under an older one
    When its agent writes a note
    Then the note is filed under the older session

  @D1810
  Scenario: a call that left no record is never answered for a session it only might be
    Given two sessions of the main checkout are live and a call whose own record was not found
    When the agent asks for the status
    Then the reply says the session could not be told, and names no session as this one

  @D1811
  Scenario: a record left from before a /clear never names the session of a later call
    Given a call id the client used before a /clear and sends again long after it, with no new record
    When the later call writes a note
    Then the note is not filed as told by the call's record

  @D1814
  Scenario: a note first filed under the wrong window gets its session and its writer from its own echo
    Given a note filed by a guess under the other window's session
    When the note's echo is read
    Then the note names the session that wrote it and that session's agent as its writer

  @D1814
  Scenario: a bookmark filed by a guess under the other window's session never retires that window's bookmark
    Given the second window's live bookmark and a bookmark of the first filed by a guess under the second's session
    When the first window's bookmark has its echo read
    Then each window's bookmark is live in its own session

  @D1810
  Scenario: a new chapter summary retires the earlier one with two windows open
    Given the main checkout's chapter summary and two sessions of it live
    When the first session's agent writes a chapter summary that supersedes it
    Then the earlier one is no longer a live resume pointer
