# Design note: on Windows a hook must not read the session marker under its own parent's number (found by the batch 7 gate, 2026-12-24)

Not a build. A designer writes the note, a second reader attacks it; both read-only; both files go outside the
repository, to the paths your prompt names. Then the coordinator briefs a builder.

## The fault

`docs/build/beta.6/gate-batch7.md`, "For the owner", question 1, says it in full: on Windows every hook runs
under a shell of its own, the hooks keep a marker per parent process number (`src/session-beacon.ts`), a marker
is left at every prompt and never removed, and Windows gives numbers out again quickly. So a `/clear` whose
start hook's shell happens to get a number an earlier, unrelated hook's shell had reads that marker, records the
new session as continuing the wrong one, hands its packet the wrong chapter and carries over what the wrong
session held open; and a prompt under a reused number refreshes an old marker, so an ended session reads as
live. The fault is older than batch 7. Unit u22 (in its fix round, `docs/build/beta.6/batch7/`) already took the
process rung out of the SERVER's exact rungs on Windows (the design's F7); this is the hooks' half.

The tester's machine, read by a collector on 2026-12-24 (counts only): 130 marker files, the oldest five weeks
old; three of his five active sessions began with a `/clear`, none linked to the one before; 26 own-agent
registrations, half of the recent ones never used.

## What the note must settle

1. Every reader and writer of the marker in the hooks (session start with each source, the prompt hook, the
   stop hook, a fork's link, the server's own read), and what each does on Windows today under a fresh number
   and under a reused one. Read from the source, with file and line.
2. The smallest change that makes a wrong link impossible on Windows: the gate proposes that no hook there
   reads the marker under its own parent's number (a `/clear` and a `/branch` say they could not tell; a prompt
   writes its own session). Weigh it against keying the marker by `CLAUDE_PID` (the design's unit 2 in
   `design-windows-identity.md`, held back for want of a fact from the tester: whether a reloaded window's
   startup id is the id the hooks carry). Could this unit do both safely, or must unit 2 still wait? The
   collector's output shows `CLAUDE_PID` set in the agent's shell and today's session with one start whose id is
   the hooks' id; it does not show a reload.
3. What is lost on Windows by not reading the marker (what a `/clear` then does without its link: the packet,
   the carried work, the chain), and whether the journal says so to the agent and in doctor.
4. Markers that are never removed: is that a fault on every system (a reused number on Linux), and what is the
   smallest honest bound?
5. Proof: what the Windows lane of the matrix can show (it starts node directly; unit u22 adds a stand-in
   through the real `.cmd` wrappers, `tests/session-through-wrappers.test.ts` on its branch), and what stays
   unproven without a real client there.
6. The build: size, files, scenarios in owner language, docket rows amended (D216, D251 and what else), the
   README's sentence on Windows, and what stays a stated limit.

The attacker checks every fact against the source and tries to break the recommended change: a link that was
right today and is lost; a Linux or macOS session changed by a Windows-only rule; a session wrongly revived or
wrongly ended; a marker read through another door. BREAKS, WEAKENS or NOTE, each with how it was checked.

Keep both files free of home paths, host names, account names and the tester's name.
