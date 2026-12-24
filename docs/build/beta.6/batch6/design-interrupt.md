# Design note: Claude Code's `Interrupt` event, so that a call the developer stops is kept (ruled in principle 2026-12-24)

Not a build. Two agents, one after the other: a designer writes the note, a second reader attacks it. Nothing in
the repository is changed by either; the note and the attack go to the files your prompt names, outside the
repository. The coordinator then writes the builder's brief from both.

## The hole

The charter's rule (`AGENTS.md`, "Design decisions", 2): no invocation is ever filtered out, and a dropped event
leaves a visible `[capture gap]` marker. A call the developer stops with Esc breaks it. Recorded twice on Claude
Code 2.1.358 (2026-12-24; the account is `recordings-clients.md` in the notes folder, the recordings are the
folders it names, which hold private text: read them where they are, copy nothing into the repository, quote no
path, name or id): the client fires `PreToolUse`, then `Interrupt`, and nothing after it: no `PostToolUse`,
`PostToolUseFailure`, `PostToolBatch` or `Stop`. The journal holds the prompt and nothing else: no entry for the
call, no gap. An interrupted text reply leaves nothing either. The 2.1.332 recording already said "the interrupt
sends no event"; `Interrupt` exists since 2.1.335 and is not wired. `tests/fixtures/claude-code-hooks/events.json`
and the README say a failed call's event also fires for an interrupted one; neither recording shows that.

The `Interrupt` payload, as recorded: the common fields (session, transcript path, working directory, prompt
id, model) and `source`, `reason`, `via`. It names no call.

## The owner's ruling, 2026-12-24

Wire it in beta.6 "at the smallest honest size": a row saying the turn was interrupted, plus the calls the
transcript shows had no result, if the transcript holds them at that moment; no hook added to every tool call
(a process start for each call is too dear); a design and an attack first. He also agreed these fixes belong
before beta.6 ships.

## What the note must settle

1. **What is in the transcript when `Interrupt` fires.** From the two recordings (and a third the designer may
   NOT drive: say what a further recording would have to show): is the stopped call's `tool_use` there, with its
   id and input; is the partial reply; is anything written after the hook returns that the hook cannot see? The
   client's files are read only through `readClientFile` (`AGENTS.md`, subagent-endings): its bounds apply.
2. **What is journaled, and as what.** Compare the three precedents and say which each part follows: Codex CLI's
   interrupted turn (`src/hooks/codex-calls.ts`, `src/persistence/capture-marks.ts`: an account at `PreToolUse`,
   a `no-result` entry at the turn's end, marked resolved if a result lands later, D408 and the rows after it);
   the `turn-failed` row of a failure that names no subagent (`src/subagent-endings.ts`); Antigravity CLI's
   calls read from its transcript (`src/hooks/agy.ts`). An entry for the stopped call must carry the call's own
   id where the transcript gives it, so that a result that does land later (does it ever?) resolves it and the
   census counts one call. What the row says, whose lane it is in (a subagent's turn can be interrupted too:
   what does the payload carry then?), how it ranks, what retention does with it.
3. **What the interrupt ends.** No `Stop` follows: which of the stop hook's duties are skipped today (the
   bookmark ask, a leg's settling, the status publisher, the background-task list) and which of them an
   interrupt should and should not do. An interrupt is not an end: the developer usually types next.
4. **Install.** A new event in the hooks block: what a client older than 2.1.335 does with a hook event it does
   not know (read what the settings schema and the older recordings show; the idle-compaction key's version
   floors in `src/server/idle-compaction.ts` are the precedent for gating by version), what doctor says, what
   uninstall takes back, what a reinstall over an existing block changes byte for byte. Codex CLI runs the same
   scripts through its own block and already has an `Interrupt`: nothing of Codex's may change.
5. **The other event**, `PreSkillShellCommand` (2.1.332+; a skill's injected command, no event after it): the
   coordinator's choice is to list it in `events.json` as not captured, with what is lost. Say if that is wrong.
6. **Proof.** Fixtures are recordings replayed through what install wires, never written by hand. The two
   recordings of 2026-12-24 hold private text and are not yet read for it: say exactly which files and lines a
   fixture would need, so the coordinator can read and scrub those and nothing else. Which scenarios, in owner
   language; which docket rows are amended (D400, D401, D402 and the event list's rows at the least).
7. The smallest build that is honest, its size, and what stays a stated limit (a call stopped on a client below
   the floor; a transcript that does not hold the call).

The attacker reads the note cold, checks its facts against the source and the recordings, and tries to break
the recommended design: a stopped call journaled twice, or as a success, or in the wrong lane; an interrupt
taken for an end; an older client broken by the new hook entry; a row that claims a call ran when the developer
stopped it before it started. Each finding is BREAKS, WEAKENS or NOTE, with how it was checked.

Keep both files free of home paths, host names, account names and anything quoted from a recording's text.
