# Unit u22-windows-identity: the call's own record names the session where nothing exact does (D598; ruled 2026-12-24)

Branch `b6/u22-windows-identity`. Docket range D1810 to D1815. Base: `beta.6/scoping`.
Rules: `docs/build/beta.6/batch7/COMMON.md` and the files it names.
Design: `design-windows-identity.md`; attack: `design-windows-identity-attack.md` (verdict: build with changes);
their probes: `windows-identity-probe/`. All in the notes folder.

## The defect

On Windows the server and every hook run under a shell of their own, so no rung that compares processes can tie
a server to its session. One conversation whose window was reloaded holds two session ids; status reads
"ambiguous" and the agent's notes are stamped with a guess. The tester's report (D598) is this.

## What the owner ruled

The call's own record is evidence of the session. Since D1240 the PreToolUse hook writes one file per
treecontext call, named by the call's id and holding the session and the calling agent; the server reads it by
the id in its own request and uses it only where it names a session the server already knows as its own. Ruled:
where no exact rung tells the session, the record names it, for that call. Built in beta.6 with every change of
the attack, not waiting for the tester: where the client sends no id, behaviour stays as it is today. Linux and
macOS keep their process rung above the record (design, section 7, item 5).

Build the design's unit 1 (its section 4, route 1; section 7; the scenarios and docket rows it drafts: the row
ends D598's deferral and amends D1240 and with it D1350), with the attack's findings, all of them:

1. **The heal order (BREAKS).** Do not let the writer heal act on a row whose session is still a guess. Leave
   the writer heal's gate as it is and run the session heal before the writer heal in the drain. The attack ran
   this and names seven test files it did NOT run that read the heal (`dedup-rulings`, `lane-door`,
   `legs-and-runs`, `checkpoint-cap`, `workflow-runs`, `background-subagent`, `forks-entry`): run them. Its
   cases X1, X2 and X6 (one window retiring the other's live bookmark or chapter) become tests.
2. **A `call` stamp whose session was wrong** has its session healed by the echo and never its writer, and the
   sign the design calls S3 stays silent: fix both as the attack says.
3. **An age bound** on any record that names a session, so that a call id repeated in a later session cannot be
   answered with the session from before a `/clear`.
4. **The Windows lane.** Taking the process rung out of the exact rungs on Windows turns at least eleven
   existing tests red there (eight of session-identity, three scenarios of the forks feature): give those
   replays call records, as a real client's calls have. Do not skip them. You cannot run Windows here: say for
   each how you know it will hold, and what the matrix must show. The CI lane starts node directly and never
   through the `.cmd` wrappers; the design's proof (section 5) wants two stand-in clients through the real
   wrappers with a control that their parents differ: build that stand-in through `tests/journal/standins.ts`.
5. The docket row says `call` is exact for the writer and open to the echo for the session; the import's read of
   the session without its request (`src/server/server.ts`, near the import handler) is looked at and either
   brought under the rule or said to be a limit.

Also in this unit:

- The defect the design calls F7: on Windows the process rung can match a dead hook's reused shell number and
  keep the wrong session even after the echo. Fix as designed.
- The README states today's limit on Windows plainly: a `/clear` is not linked to the session before it. The
  repair (the design's unit 2, the marker keyed by the client's own process number) is NOT built: it waits for
  facts from the tester's machine. Do not build any of unit 2.
- The limits of the design's section 8, in the changelog and the README where a developer would look.

## Not yours

- Claude Code's `Interrupt` event, its script, the hooks block and `events.json` (unit u23, working now in
  `src/hooks/`, `src/server/installer.ts`, the fixtures).
- The status reply's shape and the rename of `other_lanes`: a later unit. You change what status says of the
  session, not how the reply is laid out.
- The exit notice (D1581, D1584): it does not reopen. The fence's reason is reworded as the design says, starting
  from the entry as unit u21 left it (D1798, and the Declined entry's cited line, which a mutant row quotes: keep
  that line). The fence entry on the Windows report (D1799) is replaced by the row that ends D598's deferral.
- Route 5 of the design (the lane without the session) is not built.

## Proof

- The scenarios of the design's section 7, bound through recorded payloads and recorded MCP requests where the
  fixtures hold them (`tests/fixtures/claude-code-hooks/*/*.mcp-requests.jsonl`: the client's id in `_meta`
  beside the hooks' `tool_use_id`), never a hand-written request.
- The attack's probe cases as tests, with 60 concurrent calls on one connection crossing none.
- Mutant rows, each red against its target: the record's session taken where an exact rung answers; the age
  bound removed; the heal order turned back; the record trusted for another tool than the one served.
- Every test file that reads the session rungs, the heal or the call record (search `tests/` for each function
  you change), one at a time; the shards `journal-session-echo`, `journal-forks`, `journal-orchestration` and
  `journal-workers`; `tests/search-aside.test.ts` (its statement count is a real bound).
- Typecheck, lint, the docket lint (no new finding beyond your rows), release-scan.

Hand-over: `docs/build/beta.6/u22-windows-identity.md`, with a section "What the matrix must show on Windows".
